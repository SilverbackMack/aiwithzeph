# Trading bot contest (pretend money)

Claude vs a free AI vs a coin flip, with an S&P 500 "just hold" line as the yardstick.
Everyone starts with $10,000 of pretend money. No broker, no exchange, no real trades.
This is an experiment for a video, not financial advice.

- `run.py` holds every rule, the prompt both AIs get, and the coin.
- `../data/state.json` is the live score the page at /tradingbot/ reads.
- `../data/log.jsonl` is the permanent record: every decision, the exact prompt,
  the exact answer, the model, and how long it took. Git history timestamps each one.
- `.github/workflows/trading-bots.yml` runs it at 15:00 and 19:00 UTC on trading days
  and records the closing score at 21:15 UTC, from Mon 4 Jan to Mon 11 Jan 2027.

Needs one repository secret: `ANTHROPIC_API_KEY` (pays for Claude's decisions).
The free AI is `llama3.1:8b`, run with Ollama on the same machine at no cost.

Test without touching the score: `python run.py trade --dry`
