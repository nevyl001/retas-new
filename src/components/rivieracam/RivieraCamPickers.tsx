import React, { useEffect, useMemo, useRef, useState } from "react";
import { TablerIcon } from "../ui/TablerIcon";
import {
  buildDarkCalendarMonth,
  formatMonthYearTitleEs,
  formatShortDateChipEs,
} from "../../lib/rivieracam/studioUtils";
import {
  RIVIERACAM_TIMELINE_END_MIN,
  RIVIERACAM_TIMELINE_START_MIN,
} from "../../lib/rivieracam/types";

type DarkDatePickerProps = {
  selectedDate: string;
  today: string;
  yesterday: string;
  minDate: string;
  maxDate: string;
  recordedDates: string[];
  onSelectDate: (date: string) => void;
};

const WEEKDAYS_ES = ["L", "M", "M", "J", "V", "S", "D"];

export function DarkDatePicker({
  selectedDate,
  today,
  yesterday,
  minDate,
  maxDate,
  recordedDates,
  onSelectDate,
}: DarkDatePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const initialYm = useMemo(() => {
    const m = /^(\d{4})-(\d{2})/.exec(selectedDate || today);
    if (m) return { year: Number(m[1]), month: Number(m[2]) - 1 };
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() };
  }, [selectedDate, today]);

  const [viewYear, setViewYear] = useState(initialYm.year);
  const [viewMonth, setViewMonth] = useState(initialYm.month);

  useEffect(() => {
    if (open) {
      setViewYear(initialYm.year);
      setViewMonth(initialYm.month);
    }
  }, [open, initialYm]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const recordedSet = useMemo(() => new Set(recordedDates), [recordedDates]);

  const cells = useMemo(
    () =>
      buildDarkCalendarMonth({
        year: viewYear,
        monthZeroBased: viewMonth,
        selectedDate,
        today,
        minDate,
        maxDate,
        recordedDates: recordedSet,
      }),
    [viewYear, viewMonth, selectedDate, today, minDate, maxDate, recordedSet]
  );

  const isCustomDate = selectedDate !== today && selectedDate !== yesterday;

  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  };

  return (
    <div ref={rootRef} className="rcam-dp">
      <button
        type="button"
        className={`rcam-pill rcam-dp__trigger ${isCustomDate ? "rcam-pill--active" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Elegir fecha en calendario"
        onClick={() => setOpen((o) => !o)}
      >
        <TablerIcon name="calendar" size={14} />
        <span>{isCustomDate ? formatShortDateChipEs(selectedDate) : "Calendario"}</span>
      </button>

      {open && (
        <div className="rcam-dp__popover" role="dialog" aria-label="Calendario de grabaciones">
          <div className="rcam-dp__head">
            <button
              type="button"
              className="rcam-dp__nav"
              aria-label="Mes anterior"
              onClick={() => shiftMonth(-1)}
            >
              <TablerIcon name="chevron-left" size={16} />
            </button>
            <span className="rcam-dp__month">{formatMonthYearTitleEs(viewYear, viewMonth)}</span>
            <button
              type="button"
              className="rcam-dp__nav"
              aria-label="Mes siguiente"
              onClick={() => shiftMonth(1)}
            >
              <TablerIcon name="chevron-right" size={16} />
            </button>
          </div>

          <div className="rcam-dp__weekdays" aria-hidden="true">
            {WEEKDAYS_ES.map((w, idx) => (
              <span key={idx}>{w}</span>
            ))}
          </div>

          <div className="rcam-dp__grid">
            {cells.map((cell) => {
              const cls = [
                "rcam-dp__day",
                !cell.inMonth ? "rcam-dp__day--muted" : "",
                cell.hasRecording ? "rcam-dp__day--recorded" : "",
                cell.isToday ? "rcam-dp__day--today" : "",
                cell.isSelected ? "rcam-dp__day--selected" : "",
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <button
                  key={cell.date}
                  type="button"
                  className={cls}
                  disabled={cell.disabled}
                  aria-label={`${cell.date}${cell.hasRecording ? ", con grabaciones" : ""}`}
                  aria-pressed={cell.isSelected}
                  onClick={() => {
                    onSelectDate(cell.date);
                    setOpen(false);
                  }}
                >
                  <span className="rcam-dp__day-num">{cell.day}</span>
                  {cell.hasRecording && <span className="rcam-dp__dot" aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          <div className="rcam-dp__legend">
            <span className="rcam-dp__legend-item">
              <span className="rcam-dp__dot" aria-hidden="true" />
              Día con grabaciones
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

type DarkTimePickerProps = {
  selectedMin: number;
  onSelectMinutes: (minutes: number) => void;
};

const START_HOUR = Math.floor(RIVIERACAM_TIMELINE_START_MIN / 60); // 7
const END_HOUR = Math.floor((RIVIERACAM_TIMELINE_END_MIN - 1) / 60); // 22 (último bloque 22:45–23:00)
const MAX_START_MIN = RIVIERACAM_TIMELINE_END_MIN - 1; // 22:59
const HOURS = Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, i) => START_HOUR + i);
const MINUTE_PRESETS = [0, 10, 15, 20, 30, 40, 45, 50];

export function DarkTimePicker({ selectedMin, onSelectMinutes }: DarkTimePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const clamped = Math.max(
    RIVIERACAM_TIMELINE_START_MIN,
    Math.min(MAX_START_MIN, Math.round(selectedMin))
  );
  const currentHour = Math.floor(clamped / 60);
  const currentMinute = clamped % 60;

  const [draftHour, setDraftHour] = useState(currentHour);
  const [draftMinute, setDraftMinute] = useState(currentMinute);

  useEffect(() => {
    if (open) {
      setDraftHour(currentHour);
      setDraftMinute(currentMinute);
    }
  }, [open, currentHour, currentMinute]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const draftTotalMin = Math.max(
    RIVIERACAM_TIMELINE_START_MIN,
    Math.min(MAX_START_MIN, draftHour * 60 + draftMinute)
  );
  const formattedTrigger = `${String(currentHour).padStart(2, "0")}:${String(currentMinute).padStart(2, "0")}`;
  const formattedDraft = `${String(Math.floor(draftTotalMin / 60)).padStart(2, "0")}:${String(
    draftTotalMin % 60
  ).padStart(2, "0")}`;

  const adjustMinute = (delta: number) => {
    const next = Math.max(
      RIVIERACAM_TIMELINE_START_MIN,
      Math.min(MAX_START_MIN, draftHour * 60 + draftMinute + delta)
    );
    setDraftHour(Math.floor(next / 60));
    setDraftMinute(next % 60);
  };

  return (
    <div ref={rootRef} className="rcam-tp">
      <button
        type="button"
        className={`rcam-pill rcam-tp__trigger ${open ? "rcam-pill--active" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Elegir hora exacta"
        onClick={() => setOpen((o) => !o)}
      >
        <TablerIcon name="clock" size={14} />
        <span className="rcam-tabular">{formattedTrigger}</span>
      </button>

      {open && (
        <div className="rcam-tp__popover" role="dialog" aria-label="Selector de hora exacta">
          <div className="rcam-tp__section-label">Hora</div>
          <div className="rcam-tp__hours">
            {HOURS.map((h) => {
              const disabled = h === END_HOUR && draftMinute > 0 && END_HOUR * 60 >= RIVIERACAM_TIMELINE_END_MIN;
              return (
                <button
                  key={h}
                  type="button"
                  className={`rcam-tp__cell ${draftHour === h ? "is-selected" : ""}`}
                  aria-pressed={draftHour === h}
                  onClick={() => {
                    setDraftHour(h);
                    if (h * 60 + draftMinute > RIVIERACAM_TIMELINE_END_MIN) {
                      setDraftMinute(0);
                    }
                    if (disabled) setDraftMinute(0);
                  }}
                >
                  {String(h).padStart(2, "0")}
                </button>
              );
            })}
          </div>

          <div className="rcam-tp__section-row">
            <span className="rcam-tp__section-label">Minuto</span>
            <div className="rcam-tp__stepper">
              <button
                type="button"
                className="rcam-tp__step-btn"
                aria-label="Restar 1 minuto"
                onClick={() => adjustMinute(-1)}
              >
                −1m
              </button>
              <span className="rcam-tp__step-val rcam-tabular">
                :{String(draftTotalMin % 60).padStart(2, "0")}
              </span>
              <button
                type="button"
                className="rcam-tp__step-btn"
                aria-label="Sumar 1 minuto"
                onClick={() => adjustMinute(1)}
              >
                +1m
              </button>
            </div>
          </div>

          <div className="rcam-tp__mins">
            {MINUTE_PRESETS.map((m) => {
              const blocked = draftHour * 60 + m > RIVIERACAM_TIMELINE_END_MIN;
              return (
                <button
                  key={m}
                  type="button"
                  disabled={blocked}
                  className={`rcam-tp__cell ${draftTotalMin % 60 === m ? "is-selected" : ""}`}
                  onClick={() => setDraftMinute(m)}
                >
                  :{String(m).padStart(2, "0")}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="rcam-tp__apply"
            onClick={() => {
              onSelectMinutes(draftTotalMin);
              setOpen(false);
            }}
          >
            Ir a las <span className="rcam-tabular">{formattedDraft}</span>
          </button>
        </div>
      )}
    </div>
  );
}
