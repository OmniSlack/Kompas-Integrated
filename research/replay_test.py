import unittest,tempfile,shutil,runpy
from pathlib import Path
home=Path(__file__).resolve().parent
api=runpy.run_path(str(home/'replay.py'))
class Controls(unittest.TestCase):
    def test_strict(self):
        a=dict(returned=True,opt_code=0,max_grad=.001,hess_ok=True,singular=False,conv_msgs_full=[],error_full='')
        self.assertTrue(api['accepted'](a))
        for key,value in [('max_grad',None),('max_grad',float('inf')),('max_grad',.002),('max_grad',float('nan')),('hess_ok',False),('opt_code',1),('singular',True),('conv_msgs_full','bad'),('returned',False)]:
            with self.subTest(key=key,value=value):self.assertFalse(api['accepted']({**a,key:value}))
    def test_changed_evidence(self):
        with tempfile.TemporaryDirectory() as d:
            copy=Path(d)/'copy'
            shutil.copytree(home,copy)
            p=copy/'r6/outputs/r_validation/power_r6_smoke/run_manifest.json'
            p.write_bytes(p.read_bytes().replace(b'false',b'true'))
            with self.assertRaisesRegex(ValueError,'Changed source'):api['replay'](copy)
if __name__=='__main__':unittest.main()
