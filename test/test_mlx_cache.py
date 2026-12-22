"""Offline regression tests for the serialized MLX worker. No weights needed."""
import sys
import types
import unittest
from unittest.mock import patch
from scripts.odyssey_mlx_cache import ScopedPrefixes


class FakeAPC:
    def __init__(self, *, overrides, **kwargs):
        self.opts = overrides
        self.saved = []

    def store_exact_cache(self, token_ids, prompt_cache, *, extra_hash=0):
        self.saved.append((len(token_ids), extra_hash))
        return True

    def checkpoint_prefix_length(self, *args, **kwargs):
        return 499


apc = types.SimpleNamespace(APCManager=FakeAPC, from_env=FakeAPC)


@patch.dict(sys.modules, {"mlx_vlm": types.SimpleNamespace(apc=apc)})
class PrefixTest(unittest.TestCase):
    def test_only_complete_prefill_chunks_are_saved(self):
        cache = ScopedPrefixes()
        m = cache.options("a"*64)["apc_manager"]
        self.assertEqual(m.opts["checkpoint_interval_tokens"], 256)
        self.assertFalse(m.store_exact_cache(range(255), []))
        self.assertTrue(m.store_exact_cache(range(512), [], extra_hash=7))
        self.assertEqual(m.saved, [(512, 7)])
        self.assertEqual(m.checkpoint_prefix_length(range(700)), 0)

    def test_step_and_scope_changes_rotate_state(self):
        cache = ScopedPrefixes()
        one = cache.options("b"*64)["apc_manager"]
        self.assertIs(one, cache.options("b"*64)["apc_manager"])
        alt = cache.options("b"*64, prefill_step_size=512)["apc_manager"]
        self.assertIsNot(alt, one)
        self.assertEqual(alt.opts["checkpoint_interval_tokens"], 512)
        self.assertIsNot(alt, cache.options("a"*64)["apc_manager"])
        self.assertEqual(cache.options(None), {})
        self.assertIsNot(one, cache.options("b"*64)["apc_manager"])
        self.assertEqual(cache.options("b"*64, prefill_step_size=17), {})

    def test_expiry(self):
        with patch("scripts.odyssey_mlx_cache.time.monotonic", side_effect=[1, 299, 301]):
            cache = ScopedPrefixes()
            first = cache.options("a"*64)
            self.assertEqual(cache.options("a"*64), first)
            self.assertNotEqual(cache.options("a"*64), first)
