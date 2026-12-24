"""Check the selected Muse wheel and GPU without opening or downloading weights."""

import ctypes
import subprocess
import sys

from muse_inference.download import cuda_sm
from muse_inference.resources import native_dir, resource_path
from muse_inference.runtime import check_platform
from transformers import AutoTokenizer

try:
    check_platform()
except ValueError as error:
    sys.exit(str(error))

if sys.platform == "darwin":
    metal = ctypes.CDLL("/System/Library/Frameworks/Metal.framework/Metal")
    metal.MTLCreateSystemDefaultDevice.restype = ctypes.c_void_p
    if not metal.MTLCreateSystemDefaultDevice():
        sys.exit("Muse requires a Metal device.")
else:
    # Muse falls back to the INT4 download when its device probe fails.
    if cuda_sm() is None:
        sys.exit("Muse cannot see an NVIDIA GPU. Check the driver and CUDA_VISIBLE_DEVICES.")
    driver = ctypes.CDLL("libcuda.so.1")
    version = ctypes.c_int()
    if driver.cuDriverGetVersion(ctypes.byref(version)) or version.value < 13020:
        sys.exit("Muse requires an NVIDIA driver supporting CUDA 13.2 or newer.")

# Match upstream's installed-wheel probe: --help can exit 1 even on success.
worker = native_dir() / "muse_glimmer_batching_worker"
probe = subprocess.run([worker, "--help"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
if probe.returncode not in (0, 1) or "prefix_checkpoint_prompt_end" not in probe.stdout:
    sys.exit(f"Muse native worker failed to start: {probe.stdout.strip()}")
AutoTokenizer.from_pretrained(resource_path("tokenizers/glimmer_1_5"), local_files_only=True)
