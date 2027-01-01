import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  AudioLines,
  Plus,
  LayoutGrid,
  LogOut,
  X,
  ArrowRight,
  ChevronRight,
} from "lucide-react";
import "@fontsource-variable/manrope";
import "./style.css";
import { api } from "./api";
import Builder from "./Builder";
import Room from "./Room";

function Auth({ onSuccess }) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSuccess(
        await api(
          signup ? "/signup" : "/login",
          Object.fromEntries(new FormData(e.target)),
        ),
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <h2>{signup ? "Create account" : "Sign in"}</h2>
      <p>Create and manage your polls. Anyone with a link can vote.</p>
      <label>
        Username
        <input
          name="name"
          autoComplete="username"
          required
          pattern="[a-zA-Z0-9_]{3,24}"
          title="3–24 letters, digits or underscores"
          placeholder="Your username"
        />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete={signup ? "new-password" : "current-password"}
          placeholder="At least 8 characters"
        />
      </label>
      <p role="alert">{error}</p>
      <button className="primary wide" disabled={busy}>
        {signup ? "Create account" : "Sign in"} <ArrowRight />
      </button>
      <button
        className="link wide"
        type="button"
        disabled={busy}
        onClick={() => {
          setSignup(!signup);
          setError("");
        }}
      >
        {signup ? "Already registered? Sign in" : "New here? Create account"}
      </button>
    </form>
  );
}

function Library() {
  const [list, setList] = useState();
  const [error, setError] = useState("");
  useEffect(() => {
    api("/polls")
      .then(setList)
      .catch((e) => setError(e.message));
  }, []);
  return (
    <>
      <h2>My polls</h2>
      <p role="alert">{error}</p>
      {!list && !error && "Loading…"}
      {list?.length === 0 && <p>Your polls will appear here.</p>}
      {list?.map((p) => (
        <a className="row" key={p.id} href={"/p/" + p.id}>
          <div>
            {p.poll.question}
            <small>
              {p.closed ? "Closed" : "Open"} ·{" "}
              {p.counts.reduce((a, b) => a + b, 0)} votes
            </small>
          </div>
          <ChevronRight />
        </a>
      ))}
      <a href="/" className="primary wide">
        <Plus /> New poll
      </a>
    </>
  );
}

function Modal({ close, children }) {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  return (
    <dialog ref={dialog} onCancel={close} aria-label="Account and polls">
      <button
        aria-label="Close dialog"
        className="icon dismiss"
        onClick={close}
      >
        <X />
      </button>
      {children}
    </dialog>
  );
}

function App() {
  const id = location.pathname.split("/")[2];
  const [user, setUser] = useState();
  const [modal, setModal] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    api("/me")
      .then(setUser)
      .catch((e) => setError(e.message));
  }, []);
  async function logout() {
    try {
      await api("/logout", {});
      location.reload();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <>
      <header>
        <nav>
          <a href="/" className="brand">
            <i>
              <AudioLines />
            </i>
            Pollwave
          </a>
          <div className="actions">
            {id && (
              <a href="/" className="link">
                <Plus />
                New poll
              </a>
            )}
            {user?.name ? (
              <>
                <button className="soft" onClick={() => setModal("library")}>
                  <LayoutGrid /> My polls
                </button>
                <button
                  className="icon"
                  aria-label="Sign out"
                  title={"Sign out " + user.name}
                  onClick={logout}
                >
                  <LogOut />
                </button>
              </>
            ) : (
              <button className="soft" onClick={() => setModal("auth")}>
                Sign in <ArrowRight />
              </button>
            )}
          </div>
        </nav>
      </header>
      <main>
        {error ? (
          <div role="alert">
            {error} <button onClick={() => location.reload()}>Retry</button>
          </div>
        ) : !user ? (
          <p>Connecting…</p>
        ) : id ? (
          <Room key={user.name} id={id} />
        ) : (
          <Builder user={user} login={() => setModal("auth")} />
        )}
      </main>
      {modal && (
        <Modal close={() => setModal("")}>
          {modal === "auth" ? (
            <Auth
              onSuccess={(u) => {
                setUser(u);
                setModal("");
              }}
            />
          ) : (
            <Library />
          )}
        </Modal>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
