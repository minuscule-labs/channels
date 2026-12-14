import { useEffect, useState } from "react";
import { desktopPermission, desktopPreferenceChanged, desktopPreviewsEnabled, readDesktopMode, writeDesktopMode, writeDesktopPreviews, type DesktopNotificationMode } from "../lib/desktop-notifications";
import { optionalLocalStorage } from "../lib/browser-storage";

export function DesktopNotificationSettings({ identityId }: { identityId: string }) {
  const [mode, setMode] = useState(() => readDesktopMode(optionalLocalStorage, identityId));
  const [preview, setPreview] = useState(() => desktopPreviewsEnabled(identityId));
  const [permission, setPermission] = useState(desktopPermission);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [testResult, setTestResult] = useState<"requested" | "failed">();
  useEffect(() => { setTestResult(undefined); }, [identityId, mode, permission]);
  useEffect(() => {
    const refresh = () => {
      setMode(readDesktopMode(optionalLocalStorage, identityId));
      setPreview(desktopPreviewsEnabled(identityId));
      setPermission(desktopPermission());
    };
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(desktopPreferenceChanged, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(desktopPreferenceChanged, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [identityId]);
  const save = (value: DesktopNotificationMode) => {
    try { writeDesktopMode(identityId, value); setMode(value); setError(undefined); }
    catch { setError("Could not save desktop notification preferences in this browser."); }
  };
  const enable = async () => {
    setPending(true);
    setError(undefined);
    try {
      const next = await Notification.requestPermission();
      setPermission(next);
      if (next === "granted" && readDesktopMode(optionalLocalStorage, identityId) === "off") save("mentions");
    } catch { setError("Could not request notification permission. Check your browser’s site settings."); }
    finally { setPending(false); }
  };
  const savePreview = (enabled: boolean) => {
    try { writeDesktopPreviews(identityId, enabled); setError(undefined); }
    catch { setError("Could not save the message preview preference in this browser."); }
  };
  const testNotification = () => {
    try {
      const banner = new Notification("MinuCrew", { body: "This is a test notification." });
      banner.onerror = () => setTestResult("failed");
      banner.onclick = () => banner.close();
      setTestResult("requested");
    } catch { setTestResult("failed"); }
  };
  return <div className="mt-4 border-t border-[var(--border)] pt-3">
    <label className="flex flex-wrap items-center gap-3 text-xs">
      <span>Desktop notifications</span>
      <select aria-label="Desktop notifications" value={mode}
        disabled={permission !== "granted"}
        onChange={(event) => save(event.target.value as DesktopNotificationMode)}
        className="settings-input ml-auto max-w-64 disabled:opacity-50">
        <option value="off">Off</option>
        <option value="mentions">Mentions and agent replies</option>
        <option value="all">All new messages</option>
      </select>
    </label>
    {permission === "default" ? <button type="button" className="button-secondary mt-3" disabled={pending} onClick={() => void enable()}>
      {pending ? "Requesting permission…" : "Enable desktop notifications"}
    </button> : null}
    {permission === "granted" && mode !== "off" ? <>
      <label className="mt-3 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={preview} onChange={event => savePreview(event.target.checked)} />
        Show message previews
      </label>
      <p className="mt-1 text-xs text-[var(--muted)]">{preview
        ? "Message previews may appear on your lock screen and in notification history."
        : "Message text is hidden in banners."}</p>
      <button type="button" className="button-secondary mt-3" onClick={testNotification}>Test notification</button>
      {testResult === "requested" ? <p role="status" className="mt-2 text-xs text-[var(--muted)]">Notification requested. If no banner appeared, check your system notification settings and Focus or Do Not Disturb.</p> : null}
      {testResult === "failed" ? <p role="alert" className="mt-2 text-xs text-[var(--danger)]">The browser couldn’t show a test notification. Check your browser and system notification settings.</p> : null}
    </> : null}
    {permission === "denied" ? <p role="status" className="mt-2 text-xs text-[var(--muted)]">Desktop notifications are blocked. Allow notifications in your browser’s site settings to enable them.</p> : null}
    {permission === "unavailable" ? <p role="status" className="mt-2 text-xs text-[var(--muted)]">Desktop notifications are unavailable in this browser.</p> : null}
    <p className="mt-2 text-xs leading-5 text-[var(--muted)]">Applies to this browser and identity across Workspaces. Keep MinuCrew open and connected. Inactive conversations and closed threads may miss alerts.</p>
    {error ? <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{error}</p> : null}
  </div>;
}
