import { FormEvent, ReactNode, useId, useMemo, useState } from "react";
import type { Widget, WidgetShape } from "../../api/chat";
import type { MessageKey } from "../../i18n/messages";
import { usePreferences } from "../../preferences/PreferencesProvider";

/**
 * ウィジェットの設定（見出しの ⚙ で開く）。
 * どの種類でもタイトルを変えられ、種類ごとに次の設定がある。省略したときの既定値は Widgets.tsx と合わせる。
 *   clock        … タイムゾーン・秒を表示（既定 する）・12 時間表示（既定 しない）・日付を表示（既定 する）
 *   timer        … 時間（時・分・秒、1 秒〜24 時間）・終わったら音を鳴らす（既定 しない）
 *   memo         … 文字の大きさ（既定 中）
 *   todo         … 完了したものを隠す（既定 しない）
 *   counter      … 最初の値・1 回で増減する量・最小値・最大値（空欄なら制限なし）
 *   custom       … タイトルだけ（AI が書いた中身は変えられない）
 *   admin_logs   … 表示するログのレベル
 *   admin_logins … 失敗したログインだけを表示
 *   admin_users  … タイトルだけ
 *   group        … タイトルだけ（中のウィジェットの設定は、それぞれの ⚙ で変える）
 * どの種類でも形（四角・角丸・角なし・丸・楕円）を選べる。
 * サーバー（server/src/widgets.js の normalizeWidget）でも同じ決まりで確かめ直す。
 */

const MAX_TITLE = 40;
const MAX_TIMER_SECONDS = 24 * 60 * 60;

/** 数を打つ欄の中身（空欄を残せるように文字で持つ） */
type NumberFields = Record<string, string>;

function initialNumbers(widget: Widget): NumberFields {
  switch (widget.kind) {
    case "timer":
      return {
        hours: String(Math.floor(widget.seconds / 3600)),
        minutes: String(Math.floor((widget.seconds % 3600) / 60)),
        seconds: String(widget.seconds % 60),
      };
    case "counter":
      return {
        start: String(widget.start),
        step: String(widget.step),
        min: widget.min === undefined ? "" : String(widget.min),
        max: widget.max === undefined ? "" : String(widget.max),
      };
    default:
      return {};
  }
}

/** 空欄なら undefined、数でなければ NaN */
const parseOptional = (s: string) => (s.trim() === "" ? undefined : Number(s));

/** 入力から新しいウィジェットを作る。直してほしいところがあれば、その文言のキーを返す */
function build(draft: Widget, title: string, nums: NumberFields): Widget | MessageKey {
  const trimmed = title.trim();
  if (!trimmed) return "widget.titleRequired";

  switch (draft.kind) {
    case "timer": {
      const parts = [nums.hours, nums.minutes, nums.seconds].map((s) => (s.trim() === "" ? 0 : Number(s)));
      if (parts.some((n) => !Number.isInteger(n) || n < 0)) return "widget.durationInvalid";
      const total = parts[0] * 3600 + parts[1] * 60 + parts[2];
      if (total < 1 || total > MAX_TIMER_SECONDS) return "widget.durationInvalid";
      return { ...draft, title: trimmed, seconds: total };
    }
    case "counter": {
      const start = Number(nums.start);
      const step = Number(nums.step);
      const min = parseOptional(nums.min);
      const max = parseOptional(nums.max);
      if (nums.start.trim() === "" || !Number.isFinite(start)) return "widget.counterStartInvalid";
      if (!Number.isFinite(step) || step <= 0) return "widget.counterStepInvalid";
      if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max))) return "widget.counterRangeInvalid";
      if (min !== undefined && max !== undefined && min > max) return "widget.counterRangeInvalid";
      if ((min !== undefined && start < min) || (max !== undefined && start > max)) return "widget.counterStartOutOfRange";
      const next: Widget = { kind: "counter", title: trimmed, start, step };
      if (min !== undefined) next.min = min;
      if (max !== undefined) next.max = max;
      return next;
    }
    default:
      return { ...draft, title: trimmed };
  }
}

/** 選べるタイムゾーン。ブラウザが一覧を返せないときは主なものだけ */
const FALLBACK_TIME_ZONES = [
  "UTC",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
];

function timeZoneOptions(current?: string): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  let list: string[];
  try {
    list = supported ? supported("timeZone") : FALLBACK_TIME_ZONES;
  } catch {
    list = FALLBACK_TIME_ZONES;
  }
  if (!list.includes("UTC")) list = ["UTC", ...list];
  return current && !list.includes(current) ? [current, ...list] : list;
}

interface WidgetSettingsProps {
  id: string;
  widget: Widget;
  onSave: (widget: Widget) => void;
  onCancel: () => void;
}

export default function WidgetSettings({ id, widget, onSave, onCancel }: WidgetSettingsProps) {
  const { t } = usePreferences();
  const uid = useId();
  const [title, setTitle] = useState(widget.title);
  const [draft, setDraft] = useState<Widget>(widget);
  const [nums, setNums] = useState<NumberFields>(() => initialNumbers(widget));
  const [error, setError] = useState<MessageKey | null>(null);
  const [shape, setShape] = useState<WidgetShape>(widget.shape ?? "rect");
  const zones = useMemo(() => (widget.kind === "clock" ? timeZoneOptions(widget.timeZone) : []), [widget]);

  const patch = (change: Record<string, unknown>) => setDraft((d) => ({ ...d, ...change }) as Widget);
  const setNum = (key: string) => (value: string) => setNums((n) => ({ ...n, [key]: value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = build(draft, title, nums);
    if (typeof result === "string") return setError(result);
    // 形は種類ごとの設定とは別に持つ（rect は既定なので入れない）
    const { shape: _old, ...rest } = result;
    onSave(shape === "rect" ? (rest as Widget) : ({ ...rest, shape } as Widget));
  };

  return (
    <form id={id} className="widget-settings" onSubmit={submit} noValidate>
      <Field label={t("widget.settingTitle")} htmlFor={`${uid}-title`}>
        <input
          id={`${uid}-title`}
          className="widget__input"
          value={title}
          maxLength={MAX_TITLE}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />
      </Field>

      {draft.kind === "clock" && (
        <>
          <Field label={t("widget.settingTimeZone")} htmlFor={`${uid}-tz`}>
            <select
              id={`${uid}-tz`}
              className="widget__input"
              value={draft.timeZone ?? ""}
              onChange={(e) => patch({ timeZone: e.target.value || undefined })}
            >
              <option value="">{t("widget.settingTimeZoneLocal")}</option>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </Field>
          <Check label={t("widget.settingShowSeconds")} checked={draft.showSeconds ?? true} onChange={(v) => patch({ showSeconds: v })} />
          <Check label={t("widget.settingHour12")} checked={draft.hour12 ?? false} onChange={(v) => patch({ hour12: v })} />
          <Check label={t("widget.settingShowDate")} checked={draft.showDate ?? true} onChange={(v) => patch({ showDate: v })} />
        </>
      )}

      {draft.kind === "timer" && (
        <>
          <fieldset className="widget-settings__group">
            <legend className="widget-settings__label">{t("widget.settingDuration")}</legend>
            <div className="widget-settings__duration">
              <NumberInput value={nums.hours} onChange={setNum("hours")} unit={t("widget.unitHours")} max={24} />
              <NumberInput value={nums.minutes} onChange={setNum("minutes")} unit={t("widget.unitMinutes")} max={59} />
              <NumberInput value={nums.seconds} onChange={setNum("seconds")} unit={t("widget.unitSeconds")} max={59} />
            </div>
          </fieldset>
          <Check label={t("widget.settingSound")} checked={draft.sound ?? false} onChange={(v) => patch({ sound: v })} />
        </>
      )}

      {draft.kind === "memo" && (
        <Field label={t("widget.settingFontSize")} htmlFor={`${uid}-font`}>
          <select
            id={`${uid}-font`}
            className="widget__input"
            value={draft.fontSize ?? "medium"}
            onChange={(e) => patch({ fontSize: e.target.value })}
          >
            <option value="small">{t("widget.fontSmall")}</option>
            <option value="medium">{t("widget.fontMedium")}</option>
            <option value="large">{t("widget.fontLarge")}</option>
          </select>
        </Field>
      )}

      {draft.kind === "todo" && (
        <Check label={t("widget.settingHideDone")} checked={draft.hideDone ?? false} onChange={(v) => patch({ hideDone: v })} />
      )}

      {draft.kind === "counter" && (
        <div className="widget-settings__grid">
          <Field label={t("widget.settingCounterStart")} htmlFor={`${uid}-start`}>
            <input id={`${uid}-start`} className="widget__input" inputMode="decimal" value={nums.start} onChange={(e) => setNum("start")(e.target.value)} />
          </Field>
          <Field label={t("widget.settingCounterStep")} htmlFor={`${uid}-step`}>
            <input id={`${uid}-step`} className="widget__input" inputMode="decimal" value={nums.step} onChange={(e) => setNum("step")(e.target.value)} />
          </Field>
          <Field label={t("widget.settingCounterMin")} htmlFor={`${uid}-min`}>
            <input
              id={`${uid}-min`}
              className="widget__input"
              inputMode="decimal"
              value={nums.min}
              placeholder={t("widget.noLimit")}
              onChange={(e) => setNum("min")(e.target.value)}
            />
          </Field>
          <Field label={t("widget.settingCounterMax")} htmlFor={`${uid}-max`}>
            <input
              id={`${uid}-max`}
              className="widget__input"
              inputMode="decimal"
              value={nums.max}
              placeholder={t("widget.noLimit")}
              onChange={(e) => setNum("max")(e.target.value)}
            />
          </Field>
        </div>
      )}

      {draft.kind === "custom" && <p className="widget-settings__note">{t("widget.settingCustomNote")}</p>}
      {draft.kind === "group" && <p className="widget-settings__note">{t("widget.settingGroupNote")}</p>}

      {draft.kind === "admin_logs" && (
        <Field label={t("widget.settingMinLevel")} htmlFor={`${uid}-level`}>
          <select
            id={`${uid}-level`}
            className="widget__input"
            value={draft.minLevel}
            onChange={(e) => patch({ minLevel: e.target.value })}
          >
            <option value="info">{t("widget.levelAll")}</option>
            <option value="warn">{t("adminWidget.warnAndAbove")}</option>
            <option value="error">{t("adminWidget.errorOnly")}</option>
          </select>
        </Field>
      )}

      {draft.kind === "admin_logins" && (
        <Check label={t("widget.settingOnlyFailures")} checked={draft.onlyFailures} onChange={(v) => patch({ onlyFailures: v })} />
      )}

      <fieldset className="widget-settings__group">
        <legend className="widget-settings__label">{t("widget.settingShape")}</legend>
        <div className="widget-settings__shapes" role="radiogroup" aria-label={t("widget.settingShape")}>
          {SHAPES.map(([value, label]) => (
            <label key={value} className={`widget-settings__shape${shape === value ? " widget-settings__shape--active" : ""}`}>
              <input type="radio" name={`${uid}-shape`} value={value} checked={shape === value} onChange={() => setShape(value)} />
              <span className={`widget-settings__shape-icon widget-settings__shape-icon--${value}`} aria-hidden="true" />
              {t(label)}
            </label>
          ))}
        </div>
      </fieldset>

      {error && (
        <p className="widget-settings__error" role="alert">
          {t(error)}
        </p>
      )}

      <div className="widget__actions">
        <button type="submit" className="widget__btn widget__btn--primary">
          {t("widget.save")}
        </button>
        <button type="button" className="widget__btn" onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}

/** 選べる形と、その名前 */
const SHAPES: [WidgetShape, MessageKey][] = [
  ["rect", "widget.shapeRect"],
  ["rounded", "widget.shapeRounded"],
  ["sharp", "widget.shapeSharp"],
  ["circle", "widget.shapeCircle"],
  ["ellipse", "widget.shapeEllipse"],
];

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="widget-settings__field">
      <label className="widget-settings__label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="widget-settings__check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function NumberInput({ value, onChange, unit, max }: { value: string; onChange: (v: string) => void; unit: string; max: number }) {
  return (
    <label className="widget-settings__unit">
      <input
        className="widget__input"
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {unit}
    </label>
  );
}
