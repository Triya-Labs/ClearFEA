// SPDX-License-Identifier: AGPL-3.0-or-later
// The parts every panel is drawn from (M25.2, ADR-348 items 1 and 2; SPEC 13.7): the floating
// card, the folding group, the property row with its ? mark, the three buttons, the tick, the
// pane's foot, the table of values that are only read and, since M25.7a, the result tile. Their
// styles are ui.css; a panel adds none of its own.

import { ChevronDown, CircleAlert, CircleHelp, ExternalLink, Info, TriangleAlert, X } from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type CSSProperties,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type HelpTopic, helpUrl } from "../setup/help";
import { TAB_PAST, tabOn } from "./fieldKeys";
import { Popover } from "./Popover";
import { FieldPlace } from "./refusedOnLeaving";
import "./ui.css";

/** Class names joined, the missing ones left out. */
function classes(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/* ---- The three buttons ---- */

export type ButtonKind = "main" | "plain" | "quiet";

/**
 * A button of one of three kinds: `main`, the one button a panel or a dialog is for; `plain`,
 * anything else that acts; `quiet`, a small action inside a row. It never submits a form unless
 * it is told to.
 */
export function Button({
  kind = "plain",
  danger = false,
  icon,
  className,
  children,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: ButtonKind;
  /** An action that removes something. Never with `main`. */
  danger?: boolean;
  /** A small picture before the words. */
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button type={type} className={classes("ui-button", `ui-button-${kind}`, danger && "ui-button-danger", className)} {...rest}>
      {icon}
      {children}
    </button>
  );
}

/**
 * A button that opens the browser's file chooser (M25.4). The file input is inside its label, so
 * the label's words name it; `inputProps` reach the input (accept, disabled, a click to refuse).
 */
export function FileButton({
  kind = "plain",
  icon,
  title,
  children,
  onFiles,
  ...inputProps
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "onChange"> & {
  kind?: ButtonKind;
  icon?: ReactNode;
  children?: ReactNode;
  onFiles: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <label className={classes("ui-button", `ui-button-${kind}`, "ui-file")} title={title} data-disabled={inputProps.disabled ? "" : undefined}>
      {icon}
      <span>{children}</span>
      <input type="file" className="ui-file-input" onChange={onFiles} {...inputProps} />
    </label>
  );
}

/* ---- The floating card ---- */

/**
 * A rounded card that floats over the model canvas and is only as tall as its content: the
 * settings panel, the tree, a list over the viewer. With a `title` it is a named region with a
 * head; what is given as `foot` stays at its lower edge while the rest scrolls.
 */
export function FloatingCard({
  title,
  icon,
  tag,
  label,
  hint,
  help,
  names,
  onClose,
  closeLabel = "Close",
  foot,
  className,
  children,
}: {
  title?: string;
  /** A small picture before the title. */
  icon?: ReactNode;
  /** What kind of thing the card is about, at the end of its head ("Force"). */
  tag?: string;
  /** Its name for a screen reader: for a card with no title, or one whose title is a thing's own name ("Mesh 1"). */
  label?: string;
  /** The panel's own text, which belongs to no single row, behind a ? mark in the card's head (M25.4). */
  hint?: ReactNode;
  /** The user guide's topic of that ? mark's link. */
  help?: HelpTopic;
  /** "wrap" lets a long property name take a second line in this card, where it would be cut short (M25.4). */
  names?: "wrap";
  /** For a card that is opened over the viewer and shut again (M25.4): a Close button at the end of its head. */
  onClose?: () => void;
  /** That button's name ("Close Measure"). */
  closeLabel?: string;
  /** The pane's foot (`PaneFoot`). */
  foot?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      className={classes("ui-card", className)}
      data-names={names}
      aria-labelledby={title === undefined || label !== undefined ? undefined : titleId}
      aria-label={label}
    >
      {title !== undefined && (
        <div className="ui-card-head">
          {icon !== undefined && (
            <span className="ui-card-icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <h2 id={titleId} className="ui-card-title">
            {title}
          </h2>
          {tag !== undefined && <span className="ui-card-tag">{tag}</span>}
          <HelpMark label={label ?? title ?? "this panel"} text={hint} topic={help} />
          {onClose !== undefined && (
            <button type="button" className="ui-card-close" title="Close" aria-label={closeLabel} onClick={onClose}>
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className="ui-card-body">{children}</div>
      {foot}
    </section>
  );
}

/**
 * The foot of a pane: what the panel has to say about its state on the left (Saved, the count of
 * Warnings) and its buttons on the right, the one main button last. What is given as `above`
 * takes a line of its own over them and stays in view with them, whatever the pane is scrolled
 * to: a job being waited for, with its Cancel (M24.36).
 */
export function PaneFoot({ note, above, children }: { note?: ReactNode; above?: ReactNode; children?: ReactNode }) {
  // Pressing a button leaves the field being typed in, whose line below it ("= 1.5") then goes, and
  // the foot moves up from under the mouse: the press was lost (M24.38). So the field is left on the
  // click, not on the press; what it holds was reported while it was typed.
  const buttonOf = (event: MouseEvent) => (event.target as Element).closest("button");
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only times the focus of the buttons inside, which do the work
    <div
      className="ui-pane-foot"
      onMouseDown={(event) => buttonOf(event) !== null && event.preventDefault()}
      onClickCapture={(event) => buttonOf(event)?.focus()}
    >
      {above !== undefined && <div className="ui-pane-foot-above">{above}</div>}
      <div className="ui-pane-foot-note">{note}</div>
      {children}
    </div>
  );
}

/* ---- The folding group ---- */

/**
 * Properties under a heading that folds (Definition, Scope, Advanced). The rarely changed ones
 * start folded (`defaultOpen={false}`). A folded group that holds a field with a problem opens,
 * so that what stops a save is never out of sight.
 */
export function Group({
  title,
  count,
  defaultOpen = true,
  open: asked,
  onOpenChange,
  action,
  hint,
  help,
  children,
}: {
  title: string;
  /** How many things it holds, at the end of its heading. */
  count?: number;
  defaultOpen?: boolean;
  /**
   * Whether it is open, where the panel opens it from elsewhere too (M25.7a: the run panel's
   * Share at its foot opens the Share group); `onOpenChange` hears its heading pressed.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** A small action at the end of its heading (a quiet `Button`: "Add"), beside the fold (M25.4). */
  action?: ReactNode;
  /** The group's own text, behind a ? mark at the end of its heading (M25.4). */
  hint?: ReactNode;
  /** The user guide's topic of that ? mark's link. */
  help?: HelpTopic;
  children?: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const open = asked ?? own;
  const setOpen = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const body = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  const place = useContext(FieldPlace);
  // Runs after every drawing of the group: a problem inside a folded group unfolds it.
  useEffect(() => {
    if (!open && body.current?.querySelector('[aria-invalid="true"]') != null) setOpen(true);
  });
  return (
    <section className="ui-group" data-open={open}>
      <div className="ui-group-bar">
        <h3 className="ui-group-head">
          <button
            type="button"
            className="ui-group-toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            // Tab in a field goes over the heading of an open group to its first field (M22.32).
            {...(open ? { [TAB_PAST]: "" } : {})}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown className="ui-group-chevron" size={14} aria-hidden="true" />
            {title}
            {count !== undefined && <span className="ui-group-count ui-figures">{count}</span>}
          </button>
        </h3>
        {(action !== undefined || hint !== undefined || help !== undefined) && (
          <div className="ui-group-action">
            <HelpMark label={title} text={hint} topic={help} />
            {action}
          </div>
        )}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a frame; the body is named so that a reader, and a test, finds a group by its title. */}
      <div ref={body} id={bodyId} className="ui-group-body" role="group" aria-label={title} hidden={!open}>
        <FieldPlace.Provider value={`${place}/${title}`}>{children}</FieldPlace.Provider>
      </div>
    </section>
  );
}

/* ---- The ? mark ---- */

/**
 * The ? mark at the end of a property's name (SPEC 13.7, ADR-348 item 2): a button that opens
 * the field's text, word for word as it stood under the field, and the link to the manual page
 * about it (ADR-204). Enter or Space opens it from the keyboard and Esc closes it; while it is
 * closed a screen reader still reads the text as the field's description (`describedBy`).
 * Nothing is drawn for a field with neither a text nor a topic.
 *
 * The mark of a row with a field (`field`) is not a stop of Tab, which goes from value to value:
 * F1 in the field opens it (`PropertyRow`), and Esc gives the keys back to the field (M22.32,
 * ADR-416). While the field takes no keys, being disabled, the mark is a stop as any button is.
 */
export function HelpMark({
  label,
  text,
  topic,
  textId,
  field,
}: {
  /** The field's name. */
  label: string;
  /** The field's text. */
  text?: ReactNode;
  /** The user guide's topic about the field. */
  topic?: HelpTopic;
  /** The id of the text as a screen reader finds it, for the field's `aria-describedby`. */
  textId?: string;
  /** The id of the field of the mark's row, whose F1 opens it. */
  field?: string;
}) {
  const [open, setOpen] = useState(false);
  const mark = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const fieldOf = () => (field === undefined ? null : document.getElementById(field));
  // Runs after every drawing of the row: whether its field can be typed in now.
  const [byKey, setByKey] = useState(field !== undefined);
  useEffect(() => {
    const own = fieldOf();
    setByKey(own !== null && !own.matches(":disabled"));
  });
  if (text === undefined && topic === undefined) return null;
  return (
    <>
      <button
        ref={mark}
        type="button"
        className="ui-help"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={byKey ? `Help on ${label} (F1 in the field)` : `Help on ${label}`}
        tabIndex={byKey ? -1 : undefined}
        {...{ [TAB_PAST]: "" }}
        onClick={() => setOpen(!open)}
      >
        <CircleHelp size={14} aria-hidden="true" />
        <span className="ui-vh">Help on {label}</span>
      </button>
      {/* The field's description, there whether the mark is open or not. */}
      {text !== undefined && !open && (
        <span id={textId} className="ui-vh" data-help-text="">
          {text}
        </span>
      )}
      {open && (
        <Popover anchor={mark} label={`Help on ${label}`} onClose={close} backTo={byKey ? fieldOf : undefined}>
          {text !== undefined && (
            <p id={textId} className="ui-help-text" data-help-text="">
              {text}
            </p>
          )}
          {topic !== undefined && (
            <a className="ui-help-link" href={helpUrl(topic)} target="_blank" rel="noreferrer" data-help={topic}>
              Documentation
              <span className="ui-vh">: {label}</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </Popover>
      )}
    </>
  );
}

/* ---- The property row ---- */

/** Why a row is marked: its value fails a check (red) or deserves a second look (amber). */
export type RowState = "error" | "warn";

/**
 * One property: its name on the left, the ? mark, its value on the right (ADR-348 item 2). The
 * value is a field of ./fields.tsx or, for a value that is only read, text. A row is marked, with
 * a short reason under the value, only when its value fails a check.
 *
 * `htmlFor` names the field the row's name labels. A row without it is a group named by its name
 * (a value that is only read, or several controls).
 *
 * The keys of a row (M22.32, ADR-416): F1 opens its ? mark, and Tab in its field goes to the next
 * field (./fieldKeys.ts).
 */
export function PropertyRow({
  name,
  label,
  htmlFor,
  help,
  hint,
  hintId,
  state,
  reason,
  reasonId,
  under,
  children,
}: {
  name: string;
  /** The row's name as a screen reader says it, where a field elsewhere in the panel has the row's own name. */
  label?: string;
  htmlFor?: string;
  /** The user guide's topic of the ? mark's link. */
  help?: HelpTopic;
  /** The field's text, behind the ? mark. */
  hint?: ReactNode;
  /** The id of the hint for the field's `aria-describedby`. */
  hintId?: string;
  state?: RowState;
  /** The short reason, shown while the row is marked. */
  reason?: ReactNode;
  reasonId?: string;
  /** Parts of the value that take lines of their own under it (a field's buttons). */
  under?: ReactNode;
  children?: ReactNode;
}) {
  const nameId = useId();
  const grouped = htmlFor === undefined;
  // A row without a field of its own is a group named by its name.
  const group = !grouped ? {} : label === undefined ? { role: "group", "aria-labelledby": nameId } : { role: "group", "aria-label": label };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "F1" && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
      const mark = event.currentTarget.querySelector<HTMLButtonElement>(":scope > .ui-row-help > .ui-help");
      if (mark === null) return;
      // In place of the browser's own help. The mark's pop-over, drawn elsewhere on the page, is open already.
      event.preventDefault();
      if (event.currentTarget.contains(event.target as Node)) mark.click();
    }
    tabOn(event);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only hears the keys pressed in the row's own controls
    <div className="ui-row" data-state={state} {...group} onKeyDown={onKeyDown}>
      {grouped ? (
        <span id={nameId} className="ui-row-name" title={name}>
          {name}
        </span>
      ) : (
        <label htmlFor={htmlFor} className="ui-row-name" title={name}>
          {name}
        </label>
      )}
      <span className="ui-row-help">
        <HelpMark label={label ?? name} text={hint} topic={help} textId={hintId} field={htmlFor} />
      </span>
      <div className="ui-row-value">{children}</div>
      {reason !== undefined && reason !== null && reason !== false && (
        <p id={reasonId} className="ui-row-reason" role={state === "error" ? undefined : "status"}>
          {reason}
        </p>
      )}
      {under}
    </div>
  );
}

/**
 * A value that is only read, where a field's text would stand; `figures` for a number. It is cut
 * short at the row's end unless `wrap` lets it take the lines it needs.
 */
export function RowText({
  figures = false,
  muted = false,
  wrap = false,
  children,
}: {
  figures?: boolean;
  muted?: boolean;
  wrap?: boolean;
  children?: ReactNode;
}) {
  return (
    <span className={classes("ui-row-text", figures && "ui-figures", muted && "ui-row-muted", wrap && "ui-row-wrap")}>{children}</span>
  );
}

/**
 * A property that is only read (M25.4): its name, its ? mark and its value as text, which wraps.
 * What `PropertyRow` with a `RowText` draws, in one line of a panel's code; `actions` are small
 * buttons after the value (a quiet `Button`).
 */
export function ReadRow({
  name,
  help,
  hint,
  figures = false,
  muted = false,
  state,
  reason,
  actions,
  children,
}: {
  name: string;
  help?: HelpTopic;
  hint?: ReactNode;
  figures?: boolean;
  muted?: boolean;
  state?: RowState;
  reason?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <PropertyRow name={name} help={help} hint={hint} state={state} reason={reason}>
      <RowText figures={figures} muted={muted} wrap>
        {children}
      </RowText>
      {actions}
    </PropertyRow>
  );
}

/* ---- The notice ---- */

export type NoticeKind = "warn" | "error" | "info";

const NOTICE_ICONS = { warn: TriangleAlert, error: CircleAlert, info: Info } as const;

/**
 * One line a panel shows only when it has something to say (ADR-348 item 2; M25.4): a check
 * that fails (`warn`, `error`) or what a job is doing (`info`). Its words are short; the detail
 * is where its `action` leads (a quiet `Button`: the report, Messages). An `error` is announced
 * as an alert, the others as a status, unless `role` says otherwise.
 */
export function Notice({
  kind,
  label,
  role,
  action,
  actionBelow = false,
  children,
}: {
  kind: NoticeKind;
  /** Its name for a screen reader, where a test or a reader needs to find it among others. */
  label?: string;
  role?: "alert" | "status" | "note";
  /** The way to the detail, at the end of the line. */
  action?: ReactNode;
  /** The action under the words, for words of several lines, which a button beside them would squeeze. */
  actionBelow?: boolean;
  children?: ReactNode;
}) {
  const Icon = NOTICE_ICONS[kind];
  // Each of the three roles takes a name.
  const below = actionBelow && action !== undefined && action !== null && action !== false;
  const said = { role: role ?? (kind === "error" ? "alert" : "status"), "aria-label": label };
  return (
    <div className="ui-notice" data-kind={kind} data-below={below ? "" : undefined} {...said}>
      <Icon className="ui-notice-icon" size={14} aria-hidden="true" />
      <div className="ui-notice-text">{children}</div>
      {below ? <div className="ui-notice-below">{action}</div> : action}
    </div>
  );
}

/* ---- The tick ---- */

/** A tick box with its words beside it. In a property row use `TickField` of ./fields.tsx. */
export function Tick({
  children,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { children?: ReactNode }) {
  return (
    <label className={classes("ui-tick", className)}>
      <input type="checkbox" className="ui-tick-box" {...rest} />
      <span>{children}</span>
    </label>
  );
}

/* ---- A choice of one among a few ---- */

/**
 * A choice of one among a few, each with a line that says what it is (M25.4): radio buttons under
 * a name, with the ? mark's link at the end of it. Where the choices need no line of their own a
 * `SelectField` of ./fields.tsx takes less room.
 */
export function Choices<T extends string>({
  label,
  help,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  help?: HelpTopic;
  value: T;
  options: readonly { value: T; label: string; detail?: ReactNode }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="ui-choices" disabled={disabled}>
      <legend className="ui-choices-name">
        {label}
        <HelpMark label={label} topic={help} />
      </legend>
      {options.map((option) => (
        <label key={option.value} className="ui-choice">
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>
            <span className="ui-choice-name">{option.label}</span>
            {option.detail !== undefined && <span className="ui-choice-detail">{option.detail}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/* ---- The table of values that are only read ---- */

export type ValueColumn = {
  /** The column's heading ("X", "Force"). */
  name: string;
  /** The unit of the column's numbers, after its heading. */
  unit?: string;
  /** Text, left-aligned; numbers are right-aligned with figures of equal width. */
  text?: boolean;
  /** Long text that wraps in its column instead of widening the table past its card. */
  wrap?: boolean;
};

/**
 * Values that are only read (ADR-348 item 2): a row's name, then its numbers right-aligned with
 * figures of equal width, so that a vector is three columns. No rules are drawn. `caption` names
 * the table for a screen reader and is drawn above it unless `captionHidden`. In a card too narrow
 * for a name beside its numbers a table is `stacked` (M22.26): each name has the row's whole width,
 * its numbers under it in columns of equal width.
 */
export function ValueTable({
  caption,
  captionHidden = false,
  corner = "",
  stacked = false,
  columns,
  rows,
}: {
  caption: string;
  captionHidden?: boolean;
  /** The heading over the rows' names. */
  corner?: string;
  /** Each row's name over its numbers, not beside them. */
  stacked?: boolean;
  columns: readonly ValueColumn[];
  /**
   * `head` is drawn in place of the row's name where the name is more than words (a button that
   * shows the row's thing); `state` marks a row whose values fail a check.
   */
  rows: readonly { name: string; head?: ReactNode; state?: RowState; values: readonly ReactNode[] }[];
}) {
  return (
    <table
      className={classes("ui-table", stacked && "ui-table-stacked")}
      style={stacked ? ({ "--ui-table-columns": columns.length } as CSSProperties) : undefined}
    >
      <caption className={captionHidden ? "ui-vh" : undefined}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{corner}</th>
          {columns.map((column) => (
            <th key={column.name} scope="col" className={column.text ? undefined : "ui-table-number"}>
              {column.name}
              {column.unit !== undefined && <span className="ui-table-unit">{column.unit}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name} data-state={row.state}>
            <th scope="row">{row.head ?? row.name}</th>
            {columns.map((column, index) => (
              <td key={column.name} className={column.text ? undefined : "ui-table-number"} data-wrap={column.wrap ? "" : undefined}>
                {row.values[index]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---- The result tile ---- */

/**
 * One answer of a run, drawn large (M25.7a, ADR-348 item 11): its name, its value with its unit
 * and, under them, where it is. Its ? mark holds what qualifies the value, word for word.
 * `shown` marks the tile of the quantity the model shows. A tile is a group named by its name, so
 * a screen reader says the name before the value. Tiles stand two to a row in `Tiles`.
 */
export function Tile({
  name,
  value,
  unit,
  place,
  hint,
  help,
  shown = false,
  state,
}: {
  name: string;
  /** The number as written ("183.3"), or a word where there is none ("None"). */
  value: ReactNode;
  /** The unit after it, smaller; none for a number without one. */
  unit?: string;
  /** Where the value is, or what it is against ("at (300, 0, 0) mm"). */
  place?: ReactNode;
  hint?: ReactNode;
  help?: HelpTopic;
  shown?: boolean;
  /** A tile whose value fails a check, as a row's (`RowState`). */
  state?: RowState;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would draw a frame; the tile is named so that a reader, and a test, finds it by its name.
    <div className="ui-tile" role="group" aria-label={name} data-shown={shown ? "true" : undefined} data-state={state}>
      <span className="ui-tile-name">{name}</span>
      <span className="ui-tile-value ui-figures">
        {value}
        {unit !== undefined && unit !== "" && unit !== "1" && <span className="ui-tile-unit">{` ${unit}`}</span>}
      </span>
      {place !== undefined && place !== null && <span className="ui-tile-place ui-figures">{place}</span>}
      <span className="ui-tile-help">
        <HelpMark label={name} text={hint} topic={help} />
      </span>
    </div>
  );
}

/** Result tiles, two to a row. */
export function Tiles({ children }: { children?: ReactNode }) {
  return <div className="ui-tiles">{children}</div>;
}

/* ---- Lines of a file, read only ---- */

/** One line of `CodeLines`: a line as written, a gap where lines between are left out, or how
 * many more lines there are that are not drawn. */
export type CodeLine = { kind: "line"; text: string } | { kind: "gap" } | { kind: "more"; count: number };

/**
 * Lines of a text file as they are written, in a fixed-width face, read only (M22.10: the lines
 * of solver input an item wrote). A long line wraps, its rest indented, so that no value is out
 * of sight in a narrow pane. A gap is drawn as a vertical ellipsis, lines not drawn as their count.
 */
export function CodeLines({ label, lines }: { label: string; lines: readonly CodeLine[] }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a figure would add a caption's frame; the block is named for a reader, and a test, to find it.
    <pre className="ui-code" role="group" aria-label={label}>
      {lines.map((line, k) =>
        line.kind === "line" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines are drawn once, in order, and never move.
          <span key={k} className="ui-code-line" data-comment={line.text.startsWith("**") ? "" : undefined}>
            {line.text}
          </span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: as above.
          <span key={k} className="ui-code-line ui-code-skip">
            {line.kind === "gap" ? "⋮" : `… ${line.count.toLocaleString("en-US")} more ${line.count === 1 ? "line" : "lines"}`}
          </span>
        ),
      )}
    </pre>
  );
}
