import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../icons";
import { useI18n } from "../i18n";

export function RiderSearchSelect({ riders, value, onChange }) {
  const { t } = useI18n();
  const listId = useId();
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = riders.find((rider) => String(rider._apiId) === String(value));
  const search = query.trim().toLocaleLowerCase();
  const options = [
    { value: "", label: t("office.filter.allRiders"), detail: "" },
    ...riders.map((rider) => ({ value: String(rider._apiId), label: rider.name, detail: rider.phone || "", search: `${rider.id} ${rider._apiId} ${rider.area || ""}` })),
  ].filter((option) => `${option.label} ${option.detail} ${option.search || ""}`.toLocaleLowerCase().includes(search));
  const activeIndex = Math.min(active, options.length - 1);
  const choose = (option) => {
    onChange(option.value);
    setOpen(false);
    setQuery("");
  };

  useEffect(() => {
    if (!open) return;
    const dismiss = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, listId, query]);

  return (
    <div className="rider-search-select" ref={rootRef} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <div className="rider-search-select-control">
        <Icon name="search" size={16} />
        <input ref={inputRef} role="combobox" aria-label={t("common.rider")} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off" placeholder={t("expense.searchRider")} value={open ? query : selected?.name || t("office.filter.allRiders")}
          onFocus={() => { setQuery(""); setActive(0); setOpen(true); }}
          onClick={() => { if (!open) { setQuery(""); setActive(0); setOpen(true); } }}
          onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) { setQuery(""); setActive(0); setOpen(true); }
              else setActive(Math.max(0, Math.min(options.length - 1, activeIndex + (event.key === "ArrowDown" ? 1 : -1))));
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              if (options[activeIndex]) choose(options[activeIndex]);
            } else if (event.key === "Escape") {
              event.preventDefault(); setOpen(false);
            } else if (event.key === "Tab") setOpen(false);
          }} />
        {value && <button className="icon-btn small" type="button" title={t("office.filter.allRiders")} aria-label={t("office.filter.allRiders")} onClick={() => { onChange(""); setQuery(""); setActive(0); inputRef.current?.focus(); }}><Icon name="close" size={14} /></button>}
      </div>
      {open && <div className="rider-search-select-menu">
        <div role="listbox" id={listId} aria-label={t("common.rider")}>
          {options.map((option, index) => <div role="option" id={`${listId}-${index}`} key={option.value} aria-selected={String(value) === option.value}
            className={`rider-search-select-option${index === activeIndex ? " highlighted" : ""}`}
            onMouseDown={(event) => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(option)}>
            <span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
            {String(value) === option.value && <Icon name="check" size={15} />}
          </div>)}
        </div>
        {!options.length && <p role="status">{t("expense.noRiders")}</p>}
      </div>}
    </div>
  );
}
