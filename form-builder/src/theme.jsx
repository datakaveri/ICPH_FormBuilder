import React, { useEffect, useState } from "react";

// Light / dark theme. The choice is remembered on this device. index.html
// applies it before the page draws, so a saved dark choice never flashes white.
const STORAGE_KEY = "icph-theme";
const COLORS = { light: "#1f6feb", dark: "#0d1218" };

export function currentTheme() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

export function applyTheme(theme, { save = true } = {}) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", COLORS[next]);
  if (save) {
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* private mode: the choice just is not remembered */ }
  }
  window.dispatchEvent(new CustomEvent("icph-theme-change", { detail: next }));
}

export function useTheme() {
  const [theme, setTheme] = useState(currentTheme);
  useEffect(() => {
    const sync = () => setTheme(currentTheme());
    // Another tab changed it, or this tab did through a different toggle.
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY) applyTheme(event.newValue, { save: false });
    };
    window.addEventListener("icph-theme-change", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("icph-theme-change", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return [theme, (next) => applyTheme(next)];
}

// A sliding light/dark switch: a sun on a sky-blue track by day, a moon and
// twinkling stars on a dark track by night. It is a real switch for screen
// readers ("Dark mode, on/off") and works with the keyboard.
export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      className={`theme-switch${dark ? " is-dark" : ""}`}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      <svg viewBox="0 0 64 32" width="60" height="30" aria-hidden="true" focusable="false">
        <rect className="ts-track" x="0" y="0" width="64" height="32" rx="16" />
        <g className="ts-sun">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
            <line key={deg} x1="48" y1="7.6" x2="48" y2="10" transform={`rotate(${deg} 48 16)`} />
          ))}
          <circle cx="48" cy="16" r="4.4" />
        </g>
        <g className="ts-moon">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" transform="translate(8 8) scale(.67)" />
          <path className="ts-star ts-star-1" d="M27 8.2l.9 1.9 1.9.9-1.9.9-.9 1.9-.9-1.9-1.9-.9 1.9-.9z" />
          <path className="ts-star ts-star-2" d="M30.2 17.4l.6 1.3 1.3.6-1.3.6-.6 1.3-.6-1.3-1.3-.6 1.3-.6z" />
        </g>
        <circle className="ts-knob" cx="16" cy="16" r="11" />
      </svg>
    </button>
  );
}
