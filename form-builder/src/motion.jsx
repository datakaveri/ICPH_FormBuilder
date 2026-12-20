import React, { useEffect, useRef, useState } from "react";
import { BarChart3, ClipboardList, FileText, FolderPlus, Users } from "lucide-react";

// Small animated pieces shared by every page, so motion feels the same
// everywhere. All of it uses the theme colours and stops for people who have
// asked their device to reduce motion.

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// A number that counts up to its value the first time it appears.
export function CountUp({ value, duration = 700 }) {
  const target = Number(String(value ?? "").replace(/,/g, ""));
  const isNumber = Number.isFinite(target) && String(value ?? "").trim() !== "";
  const [shown, setShown] = useState(isNumber && !reduced() ? 0 : target);
  const from = useRef(0);
  useEffect(() => {
    if (!isNumber) return undefined;
    if (reduced()) { setShown(target); return undefined; }
    let frame;
    const start = performance.now();
    const begin = from.current;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(begin + (target - begin) * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
      else from.current = target;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, isNumber, duration]);
  return isNumber ? shown.toLocaleString() : String(value ?? "");
}

const ART = { projects: FolderPlus, metaforms: FileText, forms: ClipboardList, chart: BarChart3, people: Users };

// A soft, gently moving picture for places that have nothing in them yet.
export function EmptyArt({ kind = "chart", small = false }) {
  const Icon = ART[kind] || BarChart3;
  return (
    <span className={`empty-art${small ? " small" : ""}`} aria-hidden="true">
      <i className="ea-ring" />
      <i className="ea-ring ea-ring-2" />
      <span className="ea-disc"><Icon size={small ? 20 : 28} strokeWidth={1.8} /></span>
      <i className="ea-dot ea-dot-1" />
      <i className="ea-dot ea-dot-2" />
      <i className="ea-dot ea-dot-3" />
    </span>
  );
}

// An empty area that says what is missing and what to do next.
export function EmptyState({ kind, title, text, compact = false }) {
  return (
    <div className={`empty-state motion-empty${compact ? " compact" : ""}`}>
      <EmptyArt kind={kind} small={compact} />
      <strong>{title}</strong>
      {text ? <p>{text}</p> : null}
    </div>
  );
}
