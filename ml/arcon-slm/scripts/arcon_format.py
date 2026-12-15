"""Single source of truth for Arcon chat serialization (train + inference).

Format (Qwen3 special tokens already in the Base tokenizer vocab; no new
tokens are introduced):

    <|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n{assistant}<|im_end|>

- Prompt ends with "<|im_start|>assistant\n" (generation prompt).
- A completed response ends with <|im_end|> (151645). Generation stopping
  must include both <|im_end|> and the tokenizer EOS <|endoftext|> (151643),
  because the Base checkpoint's generation_config only lists EOS.
- PAD is <|endoftext|> (tokenizer default); padding is right-side,
  labels -100 and attention 0 on padding.
"""
from __future__ import annotations

IM_START = "<|im_start|>"
IM_END = "<|im_end|>"
ASSISTANT_HEADER = f"{IM_START}assistant\n"
MAX_LEN = 1024


def prompt_text(user: str) -> str:
    return f"{IM_START}user\n{user}{IM_END}\n{ASSISTANT_HEADER}"


def full_text(user: str, assistant: str) -> str:
    return prompt_text(user) + assistant + IM_END


def encode_example(tokenizer, user: str, assistant: str, max_len: int = MAX_LEN) -> dict:
    """Tokenize one example with prompt-masked causal-LM labels.

    Raises instead of truncating: silently dropping target content is
    forbidden for this pilot. Verifies that tokenizing prompt and full text
    separately agrees on the prompt prefix (no merge across the boundary).
    """
    prompt_ids = tokenizer(prompt_text(user), add_special_tokens=False)["input_ids"]
    full_ids = tokenizer(full_text(user, assistant), add_special_tokens=False)["input_ids"]
    if full_ids[: len(prompt_ids)] != prompt_ids:
        raise ValueError("Prompt prefix mismatch between prompt/full tokenization")
    if len(full_ids) > max_len:
        raise ValueError(f"Example length {len(full_ids)} exceeds max_len {max_len}; refusing to truncate")
    labels = [-100] * len(prompt_ids) + full_ids[len(prompt_ids):]
    return {"input_ids": full_ids, "attention_mask": [1] * len(full_ids), "labels": labels}


def encode_prompt(tokenizer, user: str) -> dict:
    return tokenizer(prompt_text(user), add_special_tokens=False, return_tensors="pt")
