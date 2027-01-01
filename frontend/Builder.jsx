import React, { useState } from "react";
import {
  ArrowRight,
  Eye,
  Plus,
  X,
  LockKeyhole,
  Radio,
  Users,
  MousePointer2,
} from "lucide-react";
import { api } from "./api";

export function Stage({ label, children }) {
  return (
    <aside className="stage">
      <svg
        className="waves"
        aria-hidden="true"
        viewBox="0 0 500 540"
        preserveAspectRatio="none"
      >
        {Array.from({ length: 22 }, (_, i) => (
          <path
            key={i}
            d={`M -5 ${310 + i * 10} C 185 ${630 + i * 5},330 ${115 + i * 19},510 ${390 + i * 8}`}
          />
        ))}
      </svg>
      <div className="stageLabel">{label}</div>
      {children}
    </aside>
  );
}

function Preview({ question, options }) {
  return (
    <Stage
      label={
        <>
          <Eye /> Live preview
        </>
      }
    >
      <section className="card preview">
        <div className="status">
          <span className="dot" />
          Open
        </div>
        <h2>{question.trim() || "Your question goes here"}</h2>
        {options.map((o, i) => (
          <div className="choice" key={i}>
            <span className="circle" />
            {o.trim() || "Option " + (i + 1)}
          </div>
        ))}
        <div className="meta">
          <Users /> 0 votes <span>·</span> Single choice
        </div>
        <MousePointer2 className="cursor" aria-hidden="true" />
      </section>
      <div className="caption">This is what voters will see</div>
    </Stage>
  );
}

export default function Builder({ user, login }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", "", ""]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (options.some((o) => !o.trim()) || !question.trim()) {
      setError("Fill in the question and all options.");
      return;
    }
    if (
      new Set(options.map((o) => o.toLowerCase().trim())).size !==
      options.length
    ) {
      setError("Give each option a different name.");
      return;
    }
    if (!user.name) {
      login();
      return;
    }
    setBusy(true);
    setError("");
    try {
      const p = await api("/polls", { question, options });
      location.assign("/p/" + p.id);
    } catch (e) {
      setError(e.message);
      setBusy(false);
      if (e.status === 401) login();
    }
  }
  return (
    <div className="layout">
      <section>
        <h1>Create a poll</h1>
        <p>Ask a question, share the link, and watch the votes roll in.</p>
        <form className="card builder" onSubmit={submit}>
          <label htmlFor="question">
            Your question <small>{question.length}/160</small>
          </label>
          <input
            id="question"
            placeholder="What would you like to ask?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={160}
            required
          />
          <div className="label">
            Answer options <small>{options.length}/8</small>
          </div>
          {options.map((o, i) => (
            <div className="option" key={i}>
              <b>{String.fromCharCode(65 + i)}</b>
              <input
                aria-label={"Option " + (i + 1)}
                placeholder={"Option " + (i + 1)}
                value={o}
                maxLength={80}
                required
                onChange={(e) =>
                  setOptions(
                    options.map((v, j) => (i === j ? e.target.value : v)),
                  )
                }
              />
              {options.length > 2 && (
                <button
                  type="button"
                  className="icon"
                  aria-label={"Remove option " + (i + 1)}
                  onClick={() => setOptions(options.filter((_, j) => i !== j))}
                >
                  <X />
                </button>
              )}
            </div>
          ))}
          {options.length < 8 && (
            <button
              type="button"
              className="add wide"
              onClick={() => setOptions([...options, ""])}
            >
              <Plus /> Add option
            </button>
          )}
          <p role="alert">{error}</p>
          <button disabled={busy} className="primary wide">
            {busy ? "Creating…" : "Create poll"}
            <ArrowRight />
          </button>
          <div className="meta">
            {user.name ? (
              <>
                <Radio /> Results update in real time
              </>
            ) : (
              <>
                <LockKeyhole /> Sign in to publish · No account needed to vote
              </>
            )}
          </div>
        </form>
      </section>
      <Preview question={question} options={options} />
    </div>
  );
}
