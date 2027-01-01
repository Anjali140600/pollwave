import React, { useState, useEffect, useRef } from "react";
import {
  Check,
  Copy,
  LockKeyhole,
  QrCode,
  Users,
  Radio,
  ArrowRight,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "./api";
import { Stage } from "./Builder";

function Share() {
  const [message, setMessage] = useState("");
  const field = useRef(null);
  const url = location.origin + location.pathname;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Copied!");
    } catch {
      field.current.select();
      setMessage("Select and copy the link above");
    }
    setTimeout(() => setMessage(""), 2500);
  }
  return (
    <Stage
      label={
        <>
          <QrCode /> Share poll
        </>
      }
    >
      <div className="share">
        <div className="qr">
          <QRCodeSVG value={url} size={164} fgColor="#21194b" />
        </div>
        <h2>Invite voters</h2>
        <p>Scan the QR code or share this link</p>
        <input
          aria-label="Poll link"
          value={url}
          ref={field}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        <button className="wide" onClick={copy}>
          {message ? (
            <>
              <Check />
              {message}
            </>
          ) : (
            <>
              <Copy /> Copy link
            </>
          )}
        </button>
      </div>
    </Stage>
  );
}

// Serialize refreshes and collapse bursts into a single trailing read.
function usePoll(path) {
  const [view, setView] = useState();
  const [status, setStatus] = useState("Connecting");
  const [problem, setProblem] = useState("");
  const refresh = useRef();
  useEffect(() => {
    let stopped = false,
      reading = false,
      queued = false,
      stream;
    async function read() {
      if (reading) {
        queued = true;
        return;
      }
      reading = true;
      try {
        const next = await api(path);
        if (stopped) return;
        setView(next);
        setProblem("");
        if (next.data.closed) {
          clearInterval(fallback);
          stream?.close();
          return;
        }
        if (!stream || stream.readyState === EventSource.CLOSED) {
          stream = new EventSource("/api" + path + "/events");
          stream.onmessage = read;
          stream.onerror = () => setStatus("Reconnecting");
        }
        if (stream.readyState === 1) setStatus("Live");
      } catch (e) {
        if (!stopped) setProblem(e.message);
      } finally {
        reading = false;
        if (queued && !stopped) {
          queued = false;
          read();
        }
      }
    }
    refresh.current = read;
    read();
    const fallback = setInterval(() => {
      if (stream?.readyState !== 1) read();
    }, 5000);
    return () => {
      stopped = true;
      stream?.close();
      clearInterval(fallback);
    };
  }, [path]);
  return { view, status, problem, refresh: () => refresh.current() };
}

export default function Room({ id }) {
  const path = "/polls/" + id;
  const { view, status, problem, refresh } = usePoll(path);
  const [selected, setSelected] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!view) return <p>{problem || "Opening poll…"}</p>;
  const { data, mine, choice } = view;
  const total = data.counts.reduce((a, b) => a + b, 0);
  const canVote = !data.closed && choice < 0;
  async function action(type) {
    if (
      type === "close" &&
      !window.confirm(
        "Close voting permanently? Everyone will still see the results.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await api(path + "/" + type, type === "vote" ? { choice: selected } : {});
    } catch (e) {
      setError(e.message);
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <div className="layout room">
      <section className="card results">
        <div className="bar">
          <div
            className={
              "status " +
              (data.closed || status !== "Live" || problem ? "muted" : "")
            }
          >
            <Radio />
            {data.closed ? "Closed" : problem ? "Offline" : status}
          </div>
          <div className="meta" aria-live="polite">
            <Users />
            {total} {total === 1 ? "vote" : "votes"}
          </div>
        </div>
        <h1>{data.poll.question}</h1>
        <p>
          {data.closed
            ? "Voting has ended. Final results"
            : choice >= 0
              ? "Vote recorded. Follow the live results."
              : "Choose one option to vote."}
        </p>
        {data.poll.options.map((o, i) => {
          const percent = total
            ? Math.round((data.counts[i] / total) * 100)
            : 0;
          const checked = (canVote ? selected : choice) === i;
          return (
            <button
              key={i}
              className={"choice result " + (checked ? "checked" : "")}
              disabled={!canVote || busy}
              aria-pressed={checked}
              onClick={() => setSelected(i)}
            >
              <span className="fill" style={{ width: percent + "%" }} />
              <span className="circle">{checked && <Check />}</span>
              <span className="answer">{o}</span>
              <span className="amount">
                {percent}%
                <small>
                  {data.counts[i]} {data.counts[i] === 1 ? "vote" : "votes"}
                </small>
              </span>
            </button>
          );
        })}
        <p role="alert">{problem || error}</p>
        {canVote && (
          <button
            className="primary wide"
            disabled={busy || selected < 0}
            onClick={() => action("vote")}
          >
            Submit vote
            <ArrowRight />
          </button>
        )}
        {mine && !data.closed && (
          <button
            className="link wide"
            disabled={busy}
            onClick={() => action("close")}
          >
            <LockKeyhole />
            Close poll
          </button>
        )}
      </section>
      <Share />
    </div>
  );
}
