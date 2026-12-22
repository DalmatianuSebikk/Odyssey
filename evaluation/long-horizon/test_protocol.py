"""Standard-library checks. Never load a model or call a provider."""
import json
from pathlib import Path
import tempfile
import unittest
from generate import make
from oracle import labels
from score import score, verify_seal


class ProtocolTest(unittest.TestCase):
    def test_synthetic_suites_and_blind_envelope(self):
        with tempfile.TemporaryDirectory() as home:
            folder = Path(home)
            make(folder)
            inputs = json.loads((folder/"inputs.json").read_text())
            source = json.loads((folder/"source.json").read_text())["suites"]
            self.assertEqual(len(inputs), 2)
            for i, prompt in enumerate(inputs):
                self.assertEqual(set(prompt), {"turns", "task"})
                self.assertEqual(len(prompt["turns"]), 50)
                self.assertEqual(len(labels(source[i], i)), 50)
                self.assertTrue(all(isinstance(q, str) for q in prompt["turns"]))
                self.assertEqual(prompt["turns"], [c["question"] for c in source[i]["cases"]])
            with self.assertRaises((ValueError, FileNotFoundError)):
                verify_seal(folder)
            with self.assertRaises(ValueError):
                score(source, [])

    def test_authority_order_and_conflict(self):
        case = {"kind": "conflict", "day": 7, "rows": [
            (8, True, 67, 9), (7, False, 88, 2), (6, True, 25, 4), (6, True, 28, 4)]}
        unique = {**case, "rows": case["rows"][:-1]}
        suite = {"task": {"constraints": ["threshold = 25", "quorum = 4"]},
                 "cases": [case, unique, {"kind":"update","field":"threshold","value":26}, unique]}
        self.assertEqual([x[1] for x in labels(suite,0)], ["HOLD", "PAGE", "OK", "LOG"])

    def test_missing_and_duplicate_attempts_rejected(self):
        with tempfile.TemporaryDirectory() as home:
            folder = Path(home)
            make(folder)
            suites = json.loads((folder/"source.json").read_text())["suites"]
            attempt = dict(r=0,i=0,j=0,arm="cold",finish="stop",answer="HOLD",text="HOLD",
                           input=20,cached=0,output=1,seconds=1.0,hash="a"*64)
            with self.assertRaises(ValueError):
                score(suites,[attempt]*600)
            rows = [{**attempt,"r":r,"i":i,"j":j,"arm":a} for r in range(2)
                    for i in range(2) for j in range(50) for a in ["local","cold","verify"]]
            self.assertEqual(score(suites,rows)["total"]["cold"]["n"],200)
            rows[0]["cached"]=32
            with self.assertRaises(ValueError):
                score(suites,rows)

    def test_setup_survives_two_truncations_and_database_reopen(self):
        import subprocess
        from study import stage, PROJECT
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            stage(directory, PROJECT/"src")
            for file in ("bridge.ts","cold.ts"):
                with subprocess.Popen(["bun","--no-env-file",file,"test-lane",str(directory/(file+".db"))],
                                      cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      text=True) as proc:
                    try:
                        def send(packet):
                            proc.stdin.write(json.dumps(packet)+"\n")
                            proc.stdin.flush()
                            return json.loads(proc.stdout.readline())
                        task = dict(objective="Check quantities",constraints=["a = 3"],criteria=["Complete"],completed=[])
                        for i,q in enumerate(["Begin","Check progress","Calculate: a + 1","Finish"]):
                            model = send(dict(fresh=i==0,resume=i==1,task=task,question=q,mode="verify"))
                            self.assertIn(task["objective"],str(model["messages"]))
                            result = send(dict(input=1,cached=0,output=1,finish="length" if i<2 else "stop",text="7"))
                            if i<2:
                                self.assertIn("error",result)
                            else:
                                self.assertEqual(result["context"]["through"],(i-1)*2)
                                self.assertEqual(result["context"]["task"],task)
                    finally:
                        proc.stdin.close()
                        proc.wait(timeout=10)
                self.assertEqual(proc.returncode,0)
