// SPDX-License-Identifier: AGPL-3.0-or-later
// Files dropped on the page (M22.24): while files are dragged over the window, a note over the whole
// page says what dropping them does; letting them go hands them on. The page takes the drop
// anywhere, so nobody has to hit a small target. A field that takes files itself keeps its own drop.

import { FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./ui.css";

/** Whether a drag carries files, and not a text, a link or a picture of the page itself. */
export function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/** Whether the pointer is on a field that takes dropped files by itself. */
function onFileField(event: DragEvent): boolean {
  return event.target instanceof HTMLInputElement && event.target.type === "file";
}

/**
 * Takes files dropped anywhere on the page while it is mounted. `takes` is asked as the files come
 * over the page: false leaves them to the page (a dialog that waits for an answer is open).
 */
export function FileDrop({
  title,
  detail,
  takes,
  onFiles,
}: {
  /** What dropping the files does. */
  title: string;
  /** What kind of file, in a few words. */
  detail?: string;
  takes?: () => boolean;
  onFiles: (files: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  const latest = useRef({ takes, onFiles });
  latest.current = { takes, onFiles };

  useEffect(() => {
    const mine = (event: DragEvent) => carriesFiles(event) && !onFileField(event) && (latest.current.takes?.() ?? true);
    const move = (event: DragEvent) => {
      const taken = mine(event);
      setOver(taken);
      if (!taken) return;
      // A page that does not say it takes the files is replaced by them.
      event.preventDefault();
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "copy";
    };
    const leave = (event: DragEvent) => {
      // Between two elements of the page `relatedTarget` is the next one; out of the window it is null.
      if (event.relatedTarget === null) setOver(false);
    };
    const drop = (event: DragEvent) => {
      setOver(false);
      if (!mine(event)) return;
      event.preventDefault();
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) latest.current.onFiles(files);
    };
    // As the event comes in, so that nothing under the pointer can stop it on its way out.
    window.addEventListener("dragenter", move, true);
    window.addEventListener("dragover", move, true);
    window.addEventListener("dragleave", leave, true);
    window.addEventListener("drop", drop, true);
    return () => {
      window.removeEventListener("dragenter", move, true);
      window.removeEventListener("dragover", move, true);
      window.removeEventListener("dragleave", leave, true);
      window.removeEventListener("drop", drop, true);
    };
  }, []);

  if (!over) return null;
  return createPortal(<FileDropNote title={title} detail={detail} />, document.body);
}

/** The note over the page while files are dragged over it. */
export function FileDropNote({ title, detail }: { title: string; detail?: string }) {
  return (
    <div className="ui-drop" role="status">
      <div className="ui-drop-card">
        <FileUp size={28} aria-hidden="true" />
        <p className="ui-drop-title">{title}</p>
        {detail !== undefined && <p className="ui-drop-detail">{detail}</p>}
      </div>
    </div>
  );
}

/**
 * Keeps a file dropped where nothing takes it from replacing the page: the browser would open the
 * file in ClearFEA's place, or download it. Returns how to stop.
 */
export function keepPageOnDrop(target: Window): () => void {
  const keep = (event: DragEvent) => {
    if (event.defaultPrevented || !carriesFiles(event) || onFileField(event)) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "none";
  };
  target.addEventListener("dragover", keep);
  target.addEventListener("drop", keep);
  return () => {
    target.removeEventListener("dragover", keep);
    target.removeEventListener("drop", keep);
  };
}
