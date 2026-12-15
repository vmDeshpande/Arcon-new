"""Tokenization / serialization tests for arcon_format (no GPU needed).

Run: ml\\arcon-slm\\.venv\\Scripts\\python.exe ml\\arcon-slm\\scripts\\test_arcon_format.py
Exits non-zero on any failure.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from arcon_format import encode_example, encode_prompt, full_text, prompt_text  # noqa: E402
from transformers import AutoTokenizer  # noqa: E402

BASE = r"C:\Users\VEDANT\.cache\huggingface\hub\models--Qwen--Qwen3-1.7B-Base\snapshots\ea980cb0a6c2ae4b936e82123acc929f1cec04c1"


def main():
    tok = AutoTokenizer.from_pretrained(BASE)
    assert tok.convert_tokens_to_ids("<|im_start|>") == 151644
    assert tok.convert_tokens_to_ids("<|im_end|>") == 151645
    assert tok.eos_token_id == 151643

    user, assistant = "What is Arcon?", "Arcon is a cognitive architecture."
    enc = encode_example(tok, user, assistant)
    prompt_ids = tok(prompt_text(user), add_special_tokens=False)["input_ids"]

    # Round trip: full text decodes back.
    decoded = tok.decode(enc["input_ids"], skip_special_tokens=False)
    assert decoded == full_text(user, assistant), repr(decoded)

    # Prompt masked, response (incl. <|im_end|>) unmasked.
    assert enc["labels"][: len(prompt_ids)] == [-100] * len(prompt_ids)
    assert enc["labels"][len(prompt_ids):] == enc["input_ids"][len(prompt_ids):]
    assert enc["input_ids"][-1] == 151645
    assert enc["labels"][-1] == 151645
    assert enc["attention_mask"] == [1] * len(enc["input_ids"])

    # Prompt encoding used at inference is a prefix of the trained sequence.
    p = encode_prompt(tok, user)["input_ids"][0].tolist()
    assert enc["input_ids"][: len(p)] == p

    # Over-long examples must raise, never silently truncate.
    try:
        encode_example(tok, "word " * 4000, "answer", max_len=64)
        raise AssertionError("expected ValueError for over-long example")
    except ValueError:
        pass

    print(f"OK prompt_tokens={len(prompt_ids)} full_tokens={len(enc['input_ids'])}")


if __name__ == "__main__":
    main()
