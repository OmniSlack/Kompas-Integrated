"""Read-only, pinned r6 technical replay, no R execution or participant input."""
from pathlib import Path
import csv,math,io,sys,json,hashlib
from collections import Counter
home=Path(__file__).resolve().parent
pin="37c5263789862dfc9c71269e28d957431f877d2e75c845d6acebcd03fd4bd33d"
def require(ok,why):
    if not ok: raise ValueError(why)
def sha(b):return hashlib.sha256(b).hexdigest()
def accepted(a):
    g=a.get('max_grad')
    return (a.get('returned') is True and type(a.get('opt_code')) in (int,float)
        and a['opt_code']==0 and type(g) in (float,int) and math.isfinite(g) and 0<=g<0.002
        and a.get('hess_ok') is True and a.get('singular') is False
        and a.get('conv_msgs_full') in ([], '') and a.get('error_full')=='')
def replay(base=home):
    b=(base/'pins.json').read_bytes()
    require(sha(b)==pin,'Changed index')
    pins=json.loads(b)
    data={}
    for n,h in pins.items():
        f=base/'r6'/n
        require(f.resolve().is_relative_to((base/'r6').resolve()) and f.is_file() and not f.is_symlink(),'Invalid path')
        data[n]=f.read_bytes()
        require(sha(data[n])==h,'Changed source: '+n)
    # Load only the pinned Python source bytes. Never import an unlisted module from the archive.
    import types
    pkg=types.ModuleType('src')
    pkg.__path__=[]
    sys.modules['src']=pkg
    for name in ('config','sdt','task','manipulation_check','generate','analyze'):
        module=types.ModuleType('src.'+name)
        module.__package__='src'
        sys.modules[module.__name__]=module
        setattr(pkg,name,module)
        key='src/'+name+'.py'
        exec(compile(data[key],key,'exec'),module.__dict__)
    expected=json.loads(data['outputs/verdicts.json'])
    output=[]
    for name in pkg.config.SCENARIO_ORDER:
        rec=pkg.analyze.analyze_scenario(name,*pkg.generate.generate_scenario(name))
        rec['data_provenance']=pkg.generate.DATA_PROVENANCE
        output.append(rec)
    require(len(output)==5 and output==expected,'Unexpected synthetic result')
    prefix='outputs/r_validation/power_r6_smoke/'
    def read(n):return data[prefix+n]
    def rows(n):return list(csv.DictReader(io.StringIO(read(n).decode('utf8'))))
    run=json.loads(read('run_manifest.json'))
    grid=rows('unit_manifest.csv')
    require(run['production_complete'] is False and run['simulations_complete']==run['units_complete']==0,'Unexpected production status')
    require(len(grid)==run['units_required']==144 and run['simulations_required']==144000,'Grid size')
    require({int(r['unit_id']) for r in grid}==set(range(1,145)) and all(int(r['sims_requested'])==1000 for r in grid),'Grid identity')
    states=Counter(r['verification_status'] for r in grid)
    require(states==run['status_counts']=={'MISSING':138,'REQUEST_MISMATCH':6},'Unexpected states')
    require(run['config_hash']==pins['config/power_simulation.json'] and run['runner_hash']==pins['analysis_R/power_full_run_r6.R'],'Runner/config')
    attempts=reject=total=0
    for r in grid:
        if r['verification_status']=='MISSING':continue
        uid=int(r['unit_id'])
        stem='units/unit_%03d'%uid
        meta=json.loads(read(stem+'_meta.json'))
        require(meta['unit_id']==uid and meta['sims_requested']==meta['sims_completed']==int(r['sims_completed'])==4,'Smoke scope')
        require(meta['environment']==run['expected_environment'] and all(meta[k]==run[k] for k in ['config_hash','runner_hash']),'Mixed environment')
        for suffix,key in [('.csv','result_sha256'),('_attempts.csv','attempts_sha256'),('_attempts_full.jsonl','attempts_full_sha256')]:
            require(sha(read(stem+suffix))==meta[key],'Checksum '+stem)
        results=rows(stem+'.csv')
        logs=[json.loads(line) for line in read(stem+'_attempts_full.jsonl').splitlines()]
        require(len(logs)==len(rows(stem+'_attempts.csv'))==meta['fit_attempts_total'],'Attempt count')
        require([int(x['sim']) for x in results]==[1,2,3,4],'Simulation order')
        for a in logs:
            require(a['unit_id']==uid and a['sim'] in range(1,5) and accepted(a) is a['accepted'],'Acceptance mismatch')
            attempts+=1
            reject+=not a['accepted']
        for result in results:
            chosen=[a['level'] for a in logs if a['sim']==int(result['sim']) and a['accepted']]
            require(int(result['unit_id'])==uid and chosen==[result['level']] and result['status']=='accepted','Fallback mismatch')
            total+=1
    return dict(scope='SYNTHETIC_ONLY',scenarios=len(output),attempts=attempts,rejected=reject,smoke=total,
                production=0,required=run['simulations_required'],state='HOLD',r_executed=False,pins=pin)
if __name__=='__main__':print(json.dumps(replay()))
