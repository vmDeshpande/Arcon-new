import torch
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
path = r"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\ea980cb0a6c2ae4b936e82123acc929f1cec04c1"
bnb = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=torch.float16)
tok = AutoTokenizer.from_pretrained(path)
model = AutoModelForCausalLM.from_pretrained(path, quantization_config=bnb, device_map="auto", use_kernels=False)
model = prepare_model_for_kbit_training(model)
cfg = LoraConfig(r=8, lora_alpha=16, target_modules=["q_proj","k_proj","v_proj","o_proj"], lora_dropout=0.05, bias="none", task_type="CAUSAL_LM")
model = get_peft_model(model, cfg)
print(model.print_trainable_parameters())
# tiny forward/backward
inputs = tok("Hello Arcon", return_tensors="pt").to(model.device)
out = model(**inputs, labels=inputs["input_ids"])
print("loss", out.loss.item())
out.loss.backward()
print("grad finite:", all(torch.isfinite(p.grad).all().item() for p in model.parameters() if p.grad is not None))
model.save_pretrained(r"C:\Projects\Arcon-new\ml\arcon-slm\outputs\smoke_adapter")
print("saved")
