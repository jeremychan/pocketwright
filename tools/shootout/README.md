# Shootout

Fresh benchmark runner against GBEmulatorShootout.

- Upstream: tools/shootout-reference/ (https://github.com/energeticbark/gbemulatorshootout)
- To run full suite (requires emulators installed):
```
python -m pip install -r ../shootout-reference/requirements-core.txt
python ../shootout-reference/main.py --model DMG --model CGB
```

Pocketwright integration replaces direct harness once accuracy suite matures.
