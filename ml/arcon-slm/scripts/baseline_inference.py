import time, torch
from transformers import AutoModelForCausalLM, AutoTokenizer
path = r"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
t0=time.time()
tok = AutoTokenizer.from_pretrained(path)
load_t=time.time()-t0
print("tokenizer loaded", load_t)
t0=time.time()
model = AutoModelForCausalLM.from_pretrained(path, torch_dtype=torch.float16, device_map="auto", use_kernels=False)
print("model loaded", time.time()-t0)
print("VRAM", torch.cuda.memory_allocated()/1e9)
prompt = "What is Arcon?"
inputs = tok(prompt, return_tensors="pt").to(model.device)
t0=time.time()
out = model.generate(**inputs, max_new_tokens=64)
print("gen time", time.time()-t0)
print(tok.decode(out[0], skip_special_tokens=True))
