import os
from huggingface_hub import snapshot_download
repo = "Qwen/Qwen3-1.7B-Base"
out = snapshot_download(repo_id=repo)
print("CACHE_PATH=", out)
