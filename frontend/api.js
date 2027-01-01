export async function api(path, body) {
  const response = await fetch(
    "/api" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Pollwave": "1" },
          body: JSON.stringify(body),
        },
  );
  if (response.status === 204) return;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Object.assign(
      new Error(data?.error || "Connection failed. Please try again."),
      { status: response.status },
    );
  return data;
}
