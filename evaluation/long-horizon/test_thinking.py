import unittest
from types import SimpleNamespace
import thinking as t


class MockTokenizer:
    def apply_chat_template(self, messages, **args):
        effort=args["reasoning_effort"]
        assert args["enable_thinking"] == (effort!="off")
        assert args["add_generation_prompt"] and not args["tokenize"]
        return "<|im_start|>system\nReasoning effort is set to "+effort+".<|im_end|>\n<|im_start|>assistant\n<think>"+("</think>" if effort=="off" else "")

    def encode(self, text, **kwargs):
        return {"</think>":[90],"<think>":[91]}.get(text,[3]*10)

    def decode(self, ids, **kwargs):
        return "".join({4:"ABC",5:"DEF",6:"  ",7:"**",8:"<think>"}[i] for i in ids)


class ThinkingTest(unittest.TestCase):
    def test_activation_and_limits(self):
        for effort,limit in zip(("off","low","high","xhigh"),(512,2048,4096,8192)):
            prompt, size, cap=t.render(MockTokenizer(),"x",[],effort)
            self.assertEqual(cap,limit)
            self.assertEqual(size,10)
            self.assertIn(" "+effort+".",prompt)
        with self.assertRaises(ValueError):
            t.render(MockTokenizer(),"x",[],"max")
        with self.assertRaises(ValueError):
            t.render(SimpleNamespace(apply_chat_template=lambda *a,**k:"wrong"),"x",[],"low")

    def test_final_only(self):
        r=t.split(MockTokenizer(),[4,4,90,6,5,99],"stop","high",{99})
        self.assertEqual((r["text"],r["reasoning"],r["visible"],r["control"]),("DEF",2,2,2))
        self.assertEqual(t.split(MockTokenizer(),[4,99],"stop","off",{99})["text"],"ABC")
        self.assertEqual(t.split(MockTokenizer(),[4,90,4],"length","low",{99})["text"],"")
        self.assertEqual(t.split(MockTokenizer(),[4,4],"length","low",{99})["reasoning"],2)
        for ids in ([4,99],[90,99],[90,4,90,5,99],[91,4,90,4,99],[90,8,4,99]):
            self.assertEqual(t.split(MockTokenizer(),ids,"stop","high",{99})["text"],"")
        self.assertEqual(t.split(MockTokenizer(),[90,4,99],"stop","off",{99})["text"],"")

    def test_score_never_extracts_guesses_or_explanations(self):
        self.assertTrue(t.match("  ABC ","ABC"))
        self.assertFalse(t.match("**ABC**","ABC"))
        self.assertTrue(t.match("**ABC**","ABC",True))
        self.assertFalse(t.match("ABC\nDEF","ABC",True))
        self.assertFalse(t.match("I think ABC","ABC",True))
        self.assertFalse(t.match("ABC","AB",True))
        self.assertFalse(t.match(None,"ABC",True))


class MatrixTest(unittest.TestCase):
    def test_synthetic_matrix_uses_real_default_and_all_arms(self):
        import tempfile
        from pathlib import Path
        import matrix as m
        from study import PROJECT
        with tempfile.TemporaryDirectory() as home:
            folder=Path(home)
            m.prepare(folder,PROJECT/"src")
            self.assertNotIn("independent:",(folder/"bridge.ts").read_text())
            self.assertNotIn("taskUpdate",str(m.bare_prompt(dict(objective="goal",constraints=["x = 2"],
                criteria=["finish"],completed=[]),[],"question")))
            def fake(messages,effort,seed):
                self.assertIn("objective",str(messages).lower())
                return dict(text="OK",status="ok",cap=t.LEVELS[effort],seed=seed,hash="a"*64,
                    input=10,output=5,reasoning=0 if effort=="off" else 2,visible=4 if effort=="off" else 1,
                    control=1 if effort=="off" else 2,seconds=1.0,finish="stop",cached=0)
            m.measure(folder,fake,"bun",quiet=True)
            data=m.summarize(folder)
            self.assertEqual(len(data),12)
            self.assertTrue(all(x["n"]==20 for x in data))
            self.assertEqual([x["correct"] for x in data if x["arm"]=="current"],[4]*4)
            self.assertTrue(all(x["raw"]==2 for x in data))
            with (folder/"attempts.jsonl").open("a") as out:
                out.write("{}\n")
            with self.assertRaises(ValueError):
                m.summarize(folder)
