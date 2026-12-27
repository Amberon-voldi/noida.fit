/** Leaves the page for PayU's checkout with the form the server signed. */
export function openGateway(value: unknown): void {
  const data = value as { action?: unknown; fields?: Record<string, string> } | null;
  if (typeof data?.action !== "string" || !data.fields || !/^https:\/\/(?:test|secure)\.payu\.in\/_payment$/.test(data.action)) throw new Error("Could not start the payment. Try again.");
  const form = document.createElement("form");
  form.method = "POST";
  form.action = data.action;
  for (const [name, value] of Object.entries(data.fields)) {
    const input = document.createElement("input");
    input.type = "hidden"; input.name = name; input.value = value;
    form.append(input);
  }
  document.body.append(form);
  form.submit();
}

/** Posts and returns the JSON body, or throws the server's message. */
export async function send(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, { method: "POST", ...init }).catch(() => null);
  const data = await response?.json().catch(() => null) as { error?: string } | null;
  if (!response?.ok) throw new Error(data?.error ?? "We couldn’t reach the server. Check your connection and try again.");
  return data;
}
