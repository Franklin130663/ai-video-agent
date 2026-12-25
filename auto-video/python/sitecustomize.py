"""Python site hook: expose newer VC runtime DLLs to onnxruntime.
Run Python with PYTHONPATH including this folder (auto-video/python).
"""
import os

_VC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vc_runtime")
if os.path.isdir(_VC) and hasattr(os, "add_dll_directory"):
    try:
        os.add_dll_directory(_VC)
    except OSError:
        pass
