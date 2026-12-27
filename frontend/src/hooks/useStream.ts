import { useCallback, useEffect, useRef, useState } from "react";
import { send } from "../api";

export type OnEvent = (event: string, data: any) => void;

/** Parse server-sent events; fetch is used so the token stays in a header. */
export async function readEvents(response: Response, onEvent: OnEvent) {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop()!; // keep the incomplete tail
    for (const block of blocks) {
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) onEvent(event, JSON.parse(data));
    }
  }
}

/** One request at a time; aborted when the component unmounts. */
export function useStream() {
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(async (path: string, body: unknown, onEvent: OnEvent) => {
    controller.current?.abort();
    const current = (controller.current = new AbortController());
    setBusy(true);
    try {
      await readEvents(await send("POST", path, body, current.signal), onEvent);
    } finally {
      if (controller.current === current) setBusy(false);
    }
  }, []);

  return { busy, start };
}
