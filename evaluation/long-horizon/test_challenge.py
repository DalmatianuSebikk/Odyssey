import json
from pathlib import Path
import tempfile
import unittest


class ChallengeTest(unittest.TestCase):
    def test_decisions(self):
        from challenge_cases import solve
        # Latest eligible record per source, skip suspended sources.
        self.assertEqual(solve(0,3,7,[["A",0,6,1],["A",2,10,1],["B",3,7,1],["B",1,5,0]]),1)
        self.assertEqual(solve(1,21,4,[[9,2,1],[4,3,1],[5,1,0]]),12)
        self.assertEqual(solve(2,7,4,[[1,4,8],[2,5,5],[3,6,2],[4,3,2]]),5)
        self.assertEqual(solve(3,3,6,[[3,1],[6,1],[7,1],[1,1],[2,0]]),4)
        self.assertEqual(solve(4,12,3,[[0,2],[4,8],[6,9],[13,16]]),1)

    def test_unique_and_complete(self):
        from challenge_cases import make, answers
        suites=make()
        self.assertEqual(len(suites),10)
        self.assertEqual(len({q for s in suites for q in s["turns"]}),100)
        for suite in suites:
            results=answers(suite)
            self.assertEqual(len(results),10)
            changes=[value.split("|") for value in results if "|" in value]
            self.assertEqual(len(changes),4)
            self.assertEqual(sum(a==b for a,b,_ in changes),1)
            self.assertTrue(all(x.count("?")==1 for x in suite["turns"]))

    def test_integrity(self):
        import challenge as c
        from study import PROJECT
        with tempfile.TemporaryDirectory() as root:
            folder=Path(root)
            c.prepare(folder,PROJECT/"src")
            self.assertEqual(set(json.loads((folder/"inputs.json").read_text())[0]),{"task","turns"})
            def fake(messages,level,seed):
                return dict(text="9999999",status="ok",cap=c.LEVELS[level],seed=seed,hash="a"*64,
                    input=10,output=5,reasoning=2,visible=1,control=2,seconds=1.0,finish="stop",cached=0)
            for r in (0,1):
                c.measure(folder,fake,"bun",r,quiet=True)
            journal=folder/"round1.jsonl"
            complete=journal.read_bytes()
            journal.write_bytes(b"".join(complete.splitlines(keepends=True)[:11]))
            with self.assertRaises(FileNotFoundError):
                c.report(folder)
            partial=c.stopped(folder)
            self.assertEqual(partial["status"],"stopped")
            self.assertEqual(partial["repeatAttempts"],11)
            self.assertEqual(partial["sameTextAndFinish"],11)
            self.assertTrue(all(x["n"]==100 for x in partial["roundOne"]))
            self.assertFalse((folder/"complete.json").exists())
            journal.write_bytes(complete.splitlines(keepends=True)[0]*2)
            with self.assertRaises(ValueError):
                c.stopped(folder)
            journal.write_bytes(complete)
            c.seal(folder)
            summary=c.report(folder)
            self.assertEqual(len(summary),6)
            self.assertTrue(all(d["n"]==200 and d["repeat"]==100 and not d["correct"] for d in summary))
            with (folder/"round1.jsonl").open("a") as out:
                out.write("{}\n")
            with self.assertRaises(ValueError):
                c.report(folder)
