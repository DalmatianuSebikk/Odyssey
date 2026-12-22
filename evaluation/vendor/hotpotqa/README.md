# HotpotQA evaluation code

Source is the [HotpotQA authors' repository](https://github.com/hotpotqa/hotpot/tree/3635853403a8735609ee997664e1528f4480762a) at commit `3635853403a8735609ee997664e1528f4480762a` (14 February 2019). See [Yang et al., EMNLP 2018](https://aclanthology.org/D18-1259/). Retrieved 16 December 2026.

| File from upstream | SHA-256 |
|---|---|
| [hotpot_evaluate_v1.py](https://github.com/hotpotqa/hotpot/blob/3635853403a8735609ee997664e1528f4480762a/hotpot_evaluate_v1.py) | `d35fc91a6db21d791dbdda11daf3856e9359f5701d54e3eefba20d88fecc02c0` |
| [LICENSE.txt](https://github.com/hotpotqa/hotpot/blob/3635853403a8735609ee997664e1528f4480762a/LICENSE.txt) | `9c264489d021e5905c0544f75e292c63f78dca56acd2aec395dd36dcc41940c7` |

Both files retain their exact upstream bytes, including the final blank line in the Python file. Code terms are in [Apache License 2.0](LICENSE.txt). The separate [Odyssey bridge](../../../scripts/hotpot-scorer.py) checks the source hash before running a temporary copy in an isolated Python interpreter. It binds the imported `ujson` name to Python's standard JSON module for the two input reads. No changes were made to the scoring script. Review upstream changes and the test vectors before changing the pin.

[HotpotQA data](https://hotpotqa.github.io/) is separately published under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Public data and pretrained models are excluded from this directory. The verification fixtures are original fictional examples.
