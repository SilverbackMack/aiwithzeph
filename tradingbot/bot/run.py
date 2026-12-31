#!/usr/bin/env python3
"""AI with Zeph trading bot contest. PRETEND MONEY ONLY.

Three contestants and one reference line each start with $10,000 of pretend
money and trade the same 12 big US stocks at the same live prices under the
same rules:

  claude  - decisions made by Claude (Anthropic API)
  free    - decisions made by a free open model run with Ollama
  coin    - decisions made by coin flips
  index   - reference line: buys an S&P 500 fund on day one and holds it

Nothing here touches a broker, an exchange or real money. It is an experiment
for a video, not financial advice.

Usage:
  python run.py trade   # ask every contestant for a decision, fill trades
  python run.py mark    # just record what every portfolio is worth
Add --dry to run against a throwaway copy of the data (no date checks).
"""
import argparse
import datetime as dt
import json
import os
import re
import secrets
import shutil
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data"

# ---------------------------------------------------------------- the rules
START_CASH = 10_000.00
START_DAY = dt.date(2027, 1, 4)      # first trading day (Monday)
END_DAY = dt.date(2027, 1, 11)       # last trading day (the Monday after)
WATCHLIST = ["AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META",
             "TSLA", "NFLX", "AMD", "COST", "JPM", "DIS"]
NAMES = {"AAPL": "Apple", "MSFT": "Microsoft", "NVDA": "Nvidia", "AMZN": "Amazon",
         "GOOGL": "Alphabet (Google)", "META": "Meta", "TSLA": "Tesla",
         "NFLX": "Netflix", "AMD": "AMD", "COST": "Costco", "JPM": "JPMorgan",
         "DIS": "Disney"}
INDEX_SYMBOL = "SPY"                 # S&P 500 fund for the reference line
MAX_WEIGHT = 0.50                    # no single stock above 50% of a portfolio
MIN_TRADE = 50.0                     # smallest order, in dollars
MAX_TRADES = 6                       # orders per decision
COIN_STAKE = 1_000.0                 # dollars per coin flip
COIN_PICKS = 3                       # stocks the coin looks at per decision
NY = ZoneInfo("America/New_York")

CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL", "claude-opus-5-6")
FREE_MODEL = os.environ.get("FREE_MODEL", "llama3.1:8b")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")

BOTS = {
    "claude": {"label": "Claude", "kind": "ai"},
    "free": {"label": "Free AI", "kind": "ai"},
    "coin": {"label": "Coin flip", "kind": "coin"},
    "index": {"label": "S&P 500 (just hold)", "kind": "index"},
}

RULES_TEXT = f"""You are a contestant in a 7-day stock trading contest that uses PRETEND money.
You started with ${START_CASH:,.0f}. Your only goal is to finish with the most money.

Rules (the same for every contestant):
- You may only trade these stocks: {", ".join(WATCHLIST)}.
- Buy and sell only. No borrowing, no short selling, no options.
- Orders fill instantly at the prices shown below. There are no fees.
- No single stock may be more than {int(MAX_WEIGHT * 100)}% of your portfolio after a buy.
- Smallest order is ${MIN_TRADE:.0f}. At most {MAX_TRADES} orders per decision.
- You get two decisions per trading day. Doing nothing is allowed.
- You only see prices. You get no news.

Reply with ONE JSON object and nothing else, in exactly this shape:
{{"reasoning": "two or three plain sentences on why", "trades": [{{"action": "buy", "symbol": "AAPL", "usd": 1500}}, {{"action": "sell", "symbol": "TSLA", "usd": 800}}]}}
"usd" is the dollar amount to buy or sell. To sell a whole holding use "usd": "all".
Use an empty list for "trades" to do nothing."""


# ------------------------------------------------------------------ prices
def _get(url, timeout=25):
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0",   # Yahoo turns away longer browser strings
        "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def fetch_quote(symbol):
    """Live price plus recent daily closes, from Yahoo Finance's public chart feed."""
    last_err = None
    for attempt in range(4):
        host = "query1" if attempt % 2 == 0 else "query2"
        url = (f"https://{host}.finance.yahoo.com/v8/finance/chart/{symbol}"
               f"?range=1mo&interval=1d")
        try:
            res = _get(url)["chart"]["result"][0]
            meta = res["meta"]
            closes = [c for c in res["indicators"]["quote"][0]["close"] if c]
            price = float(meta["regularMarketPrice"])
            prev = float(meta.get("chartPreviousClose") or closes[-2])
            # closes[-1] is today's bar while the market is open
            hist = closes[:-1] if len(closes) > 1 else closes
            prev_close = hist[-1] if hist else prev

            def pct(n):
                if len(hist) >= n:
                    return round((price / hist[-n] - 1) * 100, 2)
                return None
            return {
                "price": round(price, 2),
                "time": int(meta["regularMarketTime"]),
                "day_pct": round((price / prev_close - 1) * 100, 2),
                "week_pct": pct(5),
                "month_pct": round((price / hist[0] - 1) * 100, 2) if hist else None,
            }
        except Exception as e:  # noqa: BLE001 - retry on anything, report at the end
            last_err = e
            time.sleep(2 + attempt * 3)
    raise RuntimeError(f"could not get a price for {symbol}: {last_err}")


def fetch_all():
    quotes = {}
    for s in WATCHLIST + [INDEX_SYMBOL]:
        quotes[s] = fetch_quote(s)
        time.sleep(0.4)
    return quotes


# ------------------------------------------------------------------- state
def new_state():
    return {
        "contest": {
            "start_cash": START_CASH, "start_day": START_DAY.isoformat(),
            "end_day": END_DAY.isoformat(), "watchlist": WATCHLIST,
            "names": NAMES, "index_symbol": INDEX_SYMBOL,
            "claude_model": CLAUDE_MODEL, "free_model": FREE_MODEL,
            "status": "waiting",
        },
        "bots": {k: {"label": v["label"], "cash": START_CASH, "positions": {},
                     "value": START_CASH, "trades": 0}
                 for k, v in BOTS.items()},
        "history": [],     # [{t, claude, free, coin, index}]
        "decisions": [],   # newest last
        "prices": {},
        "updated": None,
    }


def load_state(folder):
    f = folder / "state.json"
    if f.exists():
        return json.loads(f.read_text())
    return new_state()


def save_state(folder, state):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "state.json").write_text(json.dumps(state, indent=1) + "\n")


def value_of(bot, quotes):
    v = bot["cash"]
    for sym, sh in bot["positions"].items():
        v += sh * quotes[sym]["price"]
    return round(v, 2)


# ------------------------------------------------------------------ orders
def apply_trades(bot, trades, quotes, allowed):
    """Fill orders against the price snapshot. Returns (filled, rejected)."""
    filled, rejected = [], []
    if not isinstance(trades, list):
        return filled, [{"order": trades, "why": "trades was not a list"}]
    for t in trades[:MAX_TRADES]:
        try:
            action = str(t.get("action", "")).lower().strip()
            sym = str(t.get("symbol", "")).upper().strip()
            raw = t.get("usd")
            if sym not in allowed:
                raise ValueError("not on the stock list")
            price = quotes[sym]["price"]
            held = bot["positions"].get(sym, 0.0)
            if action == "sell":
                if held <= 0:
                    raise ValueError("does not own it")
                if isinstance(raw, str) and raw.strip().lower() == "all":
                    usd = held * price
                else:
                    usd = min(float(raw), held * price)
                if usd < MIN_TRADE and usd < held * price - 0.005:
                    raise ValueError("below the smallest order")
                shares = min(held, usd / price)
                if held * price - usd < 1:      # sweep dust
                    shares = held
                bot["positions"][sym] = held - shares
                if bot["positions"][sym] <= 1e-9:
                    del bot["positions"][sym]
                bot["cash"] = round(bot["cash"] + shares * price, 2)
            elif action == "buy":
                usd = bot["cash"] if isinstance(raw, str) and raw.strip().lower() == "all" else float(raw)
                usd = min(usd, bot["cash"])
                total = value_of(bot, quotes)
                room = MAX_WEIGHT * total - held * price
                note = None
                if usd > room:
                    usd, note = room, f"cut to the {int(MAX_WEIGHT * 100)}% limit"
                if usd < MIN_TRADE:
                    raise ValueError("below the smallest order, not enough cash, or at the limit")
                shares = usd / price
                bot["positions"][sym] = held + shares
                bot["cash"] = round(bot["cash"] - usd, 2)
                if note:
                    t = dict(t, note=note)
            else:
                raise ValueError("action must be buy or sell")
            bot["trades"] += 1
            filled.append({"action": action, "symbol": sym, "usd": round(shares * price, 2),
                           "shares": round(shares, 6), "price": price,
                           **({"note": t["note"]} if isinstance(t, dict) and t.get("note") else {})})
        except Exception as e:  # noqa: BLE001
            rejected.append({"order": t, "why": str(e)})
    if len(trades) > MAX_TRADES:
        rejected.append({"order": f"{len(trades) - MAX_TRADES} extra orders",
                         "why": f"more than {MAX_TRADES} orders"})
    return filled, rejected


# ------------------------------------------------------------- AI prompts
def build_prompt(bot, quotes, past, when_ny, day_no, days_total):
    lines = [f"It is {when_ny:%A %d %B %Y, %H:%M} New York time. "
             f"Trading day {day_no} of {days_total}.", "",
             "Live prices (change today, last 5 trading days, last month):"]
    for s in WATCHLIST:
        q = quotes[s]

        def f(x):
            return "n/a" if x is None else f"{x:+.2f}%"
        lines.append(f"- {s} ({NAMES[s]}): ${q['price']:,.2f} | today {f(q['day_pct'])} | "
                     f"5 days {f(q['week_pct'])} | month {f(q['month_pct'])}")
    total = value_of(bot, quotes)
    lines += ["", f"Your portfolio is worth ${total:,.2f} "
                  f"({(total / START_CASH - 1) * 100:+.2f}% since the start).",
              f"- Cash: ${bot['cash']:,.2f}"]
    for sym, sh in sorted(bot["positions"].items()):
        v = sh * quotes[sym]["price"]
        lines.append(f"- {sym}: {sh:.4f} shares worth ${v:,.2f} ({v / total * 100:.0f}% of portfolio)")
    if past:
        lines += ["", "Your last decisions:"]
        for d in past[-3:]:
            done = ", ".join(f"{x['action']} ${x['usd']:,.0f} {x['symbol']}" for x in d["filled"]) or "no trades"
            lines.append(f"- {d['time'][:16].replace('T', ' ')} UTC: {done}. You said: {d.get('reasoning', '')[:220]}")
    lines += ["", "What do you do now? Reply with the JSON object only."]
    return "\n".join(lines)


def parse_reply(text):
    """Pull the JSON object out of a model reply. Same parser for every AI."""
    text = (text or "").strip()
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, flags=re.S)
    cand = m.group(1) if m else text[text.find("{"): text.rfind("}") + 1]
    obj = json.loads(cand)
    if not isinstance(obj, dict):
        raise ValueError("reply was not a JSON object")
    return str(obj.get("reasoning", "")).strip(), obj.get("trades", [])


def ask_claude(prompt):
    import anthropic
    client = anthropic.Anthropic()
    kwargs = dict(
        model=CLAUDE_MODEL, max_tokens=16000, system=RULES_TEXT,
        output_config={"effort": "medium"},
        messages=[{"role": "user", "content": prompt}],
    )
    try:
        # If a safety filter ever declines, let the API retry on its default fallback.
        resp = client.beta.messages.create(
            betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
    except (anthropic.BadRequestError, TypeError) as e:
        print(f"  (fallback option not accepted, plain request instead: {e})")
        resp = client.messages.create(**kwargs)
    if resp.stop_reason != "end_turn":
        raise RuntimeError(f"Claude stopped early: {resp.stop_reason}")
    text = "".join(b.text for b in resp.content if b.type == "text")
    return text, {"model": resp.model, "input_tokens": resp.usage.input_tokens,
                  "output_tokens": resp.usage.output_tokens}


def ask_free(prompt):
    body = json.dumps({
        "model": FREE_MODEL, "stream": False, "format": "json",
        "messages": [{"role": "system", "content": RULES_TEXT},
                     {"role": "user", "content": prompt}],
        "options": {"num_predict": 700, "num_ctx": 4096},
    }).encode()
    req = urllib.request.Request(f"{OLLAMA_URL}/api/chat", data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=900) as r:
        out = json.loads(r.read().decode())
    return out["message"]["content"], {
        "model": out.get("model", FREE_MODEL),
        "input_tokens": out.get("prompt_eval_count"),
        "output_tokens": out.get("eval_count")}


def decide_ai(key, bot, quotes, past, when_ny, day_no, days_total):
    prompt = build_prompt(bot, quotes, past, when_ny, day_no, days_total)
    asker = ask_claude if key == "claude" else ask_free
    rec = {"prompt": prompt}
    t0 = time.time()
    for attempt in (1, 2):          # one retry, same for both AIs
        try:
            text, meta = asker(prompt)
            rec.update(meta, raw=text[:4000], seconds=round(time.time() - t0, 1))
            reasoning, trades = parse_reply(text)
            rec["reasoning"] = reasoning[:1200]
            return trades, rec
        except Exception as e:  # noqa: BLE001
            rec["error"] = f"attempt {attempt}: {type(e).__name__}: {e}"[:500]
            print(f"  {key} attempt {attempt} failed: {e}")
            time.sleep(5)
    rec["reasoning"] = "No usable answer, so no trades this time."
    rec["seconds"] = round(time.time() - t0, 1)
    return [], rec


def decide_coin(bot, quotes):
    rng = secrets.SystemRandom()
    picks = rng.sample(WATCHLIST, COIN_PICKS)
    flips, trades = [], []
    for sym in picks:
        side = rng.choice(["heads", "tails"])
        flips.append({"symbol": sym, "flip": side})
        trades.append({"action": "buy" if side == "heads" else "sell",
                       "symbol": sym, "usd": COIN_STAKE})
    words = ", ".join(f"{f['symbol']} came up {f['flip']}" for f in flips)
    return trades, {"flips": flips,
                    "reasoning": f"Heads buys ${COIN_STAKE:,.0f}, tails sells ${COIN_STAKE:,.0f}. {words}."}


# -------------------------------------------------------------------- main
def trading_days():
    d, days = START_DAY, []
    while d <= END_DAY:
        if d.weekday() < 5:
            days.append(d)
        d += dt.timedelta(days=1)
    return days


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["trade", "mark"])
    ap.add_argument("--dry", action="store_true", help="test run on a throwaway copy")
    ap.add_argument("--only", default="", help="comma list of bots to ask (dry runs)")
    args = ap.parse_args()

    now = dt.datetime.now(dt.timezone.utc)
    now_ny = now.astimezone(NY)
    folder = DATA
    if args.dry:
        folder = HERE.parent / "data-test"
        if not (folder / "state.json").exists() and (DATA / "state.json").exists():
            folder.mkdir(exist_ok=True)
            shutil.copy(DATA / "state.json", folder / "state.json")
    folder.mkdir(parents=True, exist_ok=True)
    state = load_state(folder)
    if not (folder / "state.json").exists():
        save_state(folder, state)
    days = trading_days()

    if not args.dry:
        if state["contest"]["status"] == "finished":
            print("Contest already finished. Nothing to do.")
            return 0
        if now_ny.date() < START_DAY:
            print(f"Contest starts {START_DAY}. Nothing to do yet.")
            return 0
        if now_ny.date() > END_DAY:
            print("Past the last day.")
            args.mode = "mark"

    quotes = fetch_all()
    freshest = max(q["time"] for q in quotes.values())
    age_min = (now.timestamp() - freshest) / 60
    market_open = age_min < 20 and now_ny.weekday() < 5 and \
        dt.time(9, 30) <= now_ny.time() <= dt.time(16, 0)
    print(f"{now:%Y-%m-%d %H:%M} UTC | newest price is {age_min:.0f} min old | "
          f"market {'open' if market_open else 'closed'}")

    stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    today = now_ny.date()
    day_no = (days.index(today) + 1) if today in days else 0

    if args.mode == "trade" and not (market_open or args.dry):
        print("Market is closed (weekend, holiday or out of hours). Recording values only.")
        args.mode = "mark"

    if args.mode == "trade":
        state["contest"]["status"] = "running"
        only = [x for x in args.only.split(",") if x]
        for key, info in BOTS.items():
            if only and key not in only:
                continue
            bot = state["bots"][key]
            past = [d for d in state["decisions"] if d["bot"] == key]
            print(f"- {info['label']} is deciding...")
            if info["kind"] == "ai":
                trades, rec = decide_ai(key, bot, quotes, past, now_ny, day_no, len(days))
                allowed = WATCHLIST
            elif info["kind"] == "coin":
                trades, rec = decide_coin(bot, quotes)
                allowed = WATCHLIST
            else:
                if bot["positions"] or bot["trades"]:
                    continue        # index already bought, it just holds
                trades = [{"action": "buy", "symbol": INDEX_SYMBOL, "usd": "all"}]
                rec = {"reasoning": "Buys the whole S&P 500 once and never touches it again."}
                allowed = [INDEX_SYMBOL]
            if key == "index":
                keep, globals()["MAX_WEIGHT"] = MAX_WEIGHT, 1.0
                filled, rejected = apply_trades(bot, trades, quotes, allowed)
                globals()["MAX_WEIGHT"] = keep
            else:
                filled, rejected = apply_trades(bot, trades, quotes, allowed)
            bot["value"] = value_of(bot, quotes)
            entry = {"time": stamp, "bot": key, "day": day_no, "filled": filled,
                     "rejected": rejected, "value_after": bot["value"], **rec}
            state["decisions"].append(entry)
            with (folder / "log.jsonl").open("a") as fh:
                fh.write(json.dumps(entry) + "\n")
            for x in filled:
                print(f"    {x['action']:4} ${x['usd']:>9,.2f} {x['symbol']} @ {x['price']}")
            for x in rejected:
                print(f"    rejected: {x}")
            print(f"    says: {rec.get('reasoning', '')[:300]}")

    point = {"t": stamp, "mode": args.mode}
    for key in BOTS:
        bot = state["bots"][key]
        bot["value"] = value_of(bot, quotes)
        bot["positions"] = {s: round(n, 8) for s, n in bot["positions"].items()}
        point[key] = bot["value"]
    started = state["contest"]["status"] != "waiting"
    if started or args.dry:
        state["history"].append(point)
    state["prices"] = {s: q["price"] for s, q in quotes.items()}
    state["updated"] = stamp
    if (not args.dry and started and args.mode == "mark" and
            (today > END_DAY or (today == END_DAY and now_ny.time() >= dt.time(16, 0)))):
        state["contest"]["status"] = "finished"
        print("FINAL RESULT RECORDED.")
    save_state(folder, state)

    print("\nScoreboard")
    for key, bot in sorted(state["bots"].items(), key=lambda kv: -kv[1]["value"]):
        print(f"  {bot['label']:22} ${bot['value']:>10,.2f}  "
              f"{(bot['value'] / START_CASH - 1) * 100:+.2f}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
