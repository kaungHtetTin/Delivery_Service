import { useCallback, useEffect, useId, useRef, useState } from "react";
import { fetchRiderExpenses, saveRiderExpense, reviewRiderExpense } from "../api";
import { useI18n } from "../i18n";
import { Icon } from "../icons";
import { RiderSearchSelect } from "./RiderSearchSelect";
import { dateInputValue, money } from "../utils";

export function RiderExpenseLedger({ office = false, riderId = "", riders = [], onBack, onChanged, onBusy }) {
  const { t } = useI18n();
  const [filterRider, setFilterRider] = useState(riderId);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState("");
  const [requestKey, setRequestKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const generationRef = useRef(0);
  const moreRequestRef = useRef(null);
  const scrollMarkerRef = useRef(null);
  const requestPage = office ? page : 1;
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  const load = useCallback(async () => {
    const generation = ++generationRef.current;
    moreRequestRef.current = null;
    setLoadingMore(false); setMoreError("");
    if (!office) setResult(null);
    setLoading(true); setError("");
    try {
      const next = await fetchRiderExpenses({ office, riderId: riderId || filterRider, status, page: requestPage });
      if (generation === generationRef.current) setResult(next);
    }
    catch (failure) { if (generation === generationRef.current) setError(failure?.payload?.message || failure.message); }
    finally { if (generation === generationRef.current) setLoading(false); }
  }, [office, riderId, filterRider, status, requestPage]);
  useEffect(() => {
    load();
    return () => { generationRef.current += 1; };
  }, [load]);
  const hasMore = !office && result?.ledger?.current_page < result?.ledger?.last_page;
  const loadMore = useCallback(async () => {
    if (!hasMore || loading || busy || form || loadingMore || moreRequestRef.current !== null) return;
    const generation = generationRef.current;
    moreRequestRef.current = generation;
    setLoadingMore(true); setMoreError("");
    try {
      const next = await fetchRiderExpenses({ riderId: riderId || filterRider, status, page: result.ledger.current_page + 1 });
      if (generation !== generationRef.current) return;
      setResult((previous) => {
        const entries = new Map(previous.ledger.data.map((expense) => [expense.id, expense]));
        next.ledger.data.forEach((expense) => entries.set(expense.id, expense));
        return { ...next, ledger: { ...next.ledger, data: [...entries.values()] } };
      });
    } catch (failure) {
      if (generation === generationRef.current) setMoreError(failure?.payload?.message || failure.message);
    } finally {
      if (generation === generationRef.current) { moreRequestRef.current = null; setLoadingMore(false); }
    }
  }, [hasMore, loading, busy, form, loadingMore, riderId, filterRider, status, result]);
  useEffect(() => {
    if (!hasMore || loading || loadingMore || busy || form || moreError || !scrollMarkerRef.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) loadMore();
    }, { rootMargin: "180px 0px" });
    observer.observe(scrollMarkerRef.current);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, busy, form, moreError, loadMore]);
  const changed = async () => { await load(); onChanged?.(); };
  const review = async (expense, next, note = "") => {
    setBusy(true); setError("");
    try { await reviewRiderExpense(expense, next, note); setRejecting(null); await changed(); }
    catch (failure) { setError(failure?.payload?.message || failure.message); }
    finally { setBusy(false); }
  };
  const start = (expense) => { setFormError(""); setRequestKey(crypto.randomUUID()); setForm(expense || { expense_date: dateInputValue(new Date()), category: "fuel", description: "", amount: "" }); };
  return <section className={`expense-ledger ${office ? "" : "page-section rider-expense-ledger"}`}>
    <div className="panel-heading"><div>{onBack && <button className="back-btn" onClick={onBack} type="button"><Icon name="chevronLeft" size={16} />{t("action.back")}</button>}<h2>{t("expense.title")}</h2></div><div className="row-actions"><button className="icon-btn" aria-label={t("action.refresh")} onClick={load} disabled={loading || busy} type="button"><Icon name="refresh" size={16} /></button>{!office && <button className="btn primary" onClick={() => start(null)} type="button"><Icon name="plus" size={15} />{t("expense.add")}</button>}</div></div>
    <p className="muted">{t("expense.help")}</p>
    <div className="expense-summary">{["pending", "approved", "rejected", "deducted"].map((key) => <div key={key}><small>{t(`expense.${key}`)}</small><strong>{money(result?.summary?.[key] || 0)}</strong></div>)}</div>
    <div className="filter-toolbar compact">
      {office && !riderId && <RiderSearchSelect riders={riders} value={filterRider} onChange={(value) => { setFilterRider(value); setPage(1); }} />}
      <select aria-label={t("office.field.status")} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">{t("office.filter.allStatuses")}</option>{["pending", "approved", "rejected", "deducted"].map((key) => <option key={key} value={key}>{t(`expense.${key}`)}</option>)}</select>
    </div>
    {error && <p className="auth-error" role="alert">{error}</p>}
    {loading && <p className="muted" role="status">{t("common.loadingLiveData")}</p>}
    {form && <ExpenseEntryModal busy={busy} error={formError} form={form} onChange={setForm} onClose={() => setForm(null)} onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      setBusy(true); setFormError("");
      try { await saveRiderExpense(form, requestKey); setForm(null); await changed(); }
      catch (failure) { setFormError(Object.values(failure?.payload?.errors || {}).flat().join(" ") || failure?.payload?.message || failure.message); }
      finally { setBusy(false); }
    }} />}
    {rejecting && <form className="expense-entry" onSubmit={(event) => { event.preventDefault(); review(rejecting, "rejected", reason); }}><label className="form-field"><span>{t("expense.rejectReason")}</span><textarea autoFocus required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} /></label><div className="row-actions"><button className="btn secondary" disabled={busy} type="button" onClick={() => setRejecting(null)}>{t("action.cancel")}</button><button className="btn danger" disabled={busy} type="submit">{t("expense.reject")}</button></div></form>}
    {office ? <div className="table-wrap expense-table-wrap" role="region" aria-label={t("expense.title")} tabIndex={0}>
      <table className="expense-table">
        <colgroup>
          <col className="expense-col-date" />
          <col className="expense-col-rider" />
          <col className="expense-col-category" />
          <col />
          <col className="expense-col-status" />
          <col className="expense-col-amount" />
          <col className="expense-col-actions" />
        </colgroup>
        <thead><tr>
          <th scope="col">{t("expense.date")}</th>
          <th scope="col">{t("common.rider")}</th>
          <th scope="col">{t("expense.category")}</th>
          <th scope="col">{t("expense.description")}</th>
          <th scope="col">{t("office.field.status")}</th>
          <th scope="col" className="expense-table-amount">{t("expense.amount")}</th>
          <th scope="col" className="expense-table-actions">{t("expense.actions")}</th>
        </tr></thead>
        <tbody>{result?.ledger?.data?.map((expense) => <tr key={expense.id}>
          <td><time dateTime={expense.expense_date?.slice(0, 10)}>{expense.expense_date?.slice(0, 10)}</time></td>
          <td className="expense-table-rider">{expense.rider?.name || "—"}</td>
          <td>{t(`expense.${expense.category}`)}</td>
          <td className="expense-table-description">
            <span>{expense.description}</span>
            {expense.review_note && <small><strong>{t("expense.rejectReason")}: </strong>{expense.review_note}</small>}
          </td>
          <td><span className={`expense-status expense-status-${expense.status}`}>{t(`expense.${expense.status}`)}</span>
            {expense.rider_settlement_id && <small>{t("expense.collection")} #{expense.rider_settlement_id} · {expense.settlement?.collected_at?.slice(0, 10)}</small>}
          </td>
          <td className="expense-table-amount"><strong>{money(expense.amount)}</strong></td>
          <td className="expense-table-actions">{!expense.rider_settlement_id ? <div className="row-actions">
            {expense.status !== "approved" && <button className="icon-btn expense-approve-action" aria-label={t("expense.approve")} title={t("expense.approve")} type="button" disabled={busy} onClick={() => review(expense, "approved")}><Icon name="check" size={16} /></button>}
            {expense.status !== "rejected" && <button className="icon-btn expense-reject-action" aria-label={t("expense.reject")} title={t("expense.reject")} type="button" disabled={busy} onClick={() => { setReason(""); setRejecting(expense); }}><Icon name="close" size={16} /></button>}
          </div> : <span className="muted">—</span>}</td>
        </tr>)}</tbody>
        {!loading && !result?.ledger?.data?.length && <tbody><tr><td colSpan={7} className="expense-table-empty">{t("expense.empty")}</td></tr></tbody>}
      </table>
    </div> : <div className="expense-rows">{result?.ledger?.data?.map((expense) => <article className="expense-row" key={expense.id}>
      <div className="expense-item-content">
      <div className="expense-item-heading">
        <h3>{t(`expense.${expense.category}`)}</h3>
      </div>
      <div className="expense-item-meta">
        <time dateTime={expense.expense_date?.slice(0, 10)}>{expense.expense_date?.slice(0, 10)}</time>
        {office && expense.rider && <span className="expense-item-rider">{expense.rider.name}</span>}
        <span className={`expense-status expense-status-${expense.status}`}>{t(`expense.${expense.status}`)}</span>
      </div>
      <p className="expense-item-description">{expense.description}</p>
      {expense.review_note && <p className="expense-review-note"><strong>{t("expense.rejectReason")}: </strong>{expense.review_note}</p>}
      {expense.rider_settlement_id && <small className="expense-item-collection"><Icon name="check" size={12} />{t("expense.collection")} #{expense.rider_settlement_id} · {expense.settlement?.collected_at?.slice(0, 10)}</small>}
      {!expense.rider_settlement_id && office && <div className="row-actions expense-item-actions">
        {expense.status !== "approved" && <button className="btn secondary" type="button" disabled={busy} onClick={() => review(expense, "approved")}>{t("expense.approve")}</button>}{expense.status !== "rejected" && <button className="btn secondary" type="button" disabled={busy} onClick={() => { setReason(""); setRejecting(expense); }}>{t("expense.reject")}</button>}
      </div>}
      </div>
      <div className="expense-item-side">
        {!office && !expense.rider_settlement_id && ["pending", "rejected"].includes(expense.status) && <button className="icon-btn expense-item-edit" aria-label={t("expense.edit")} title={t("expense.edit")} type="button" disabled={busy} onClick={() => start(expense)}><Icon name="edit" size={16} /></button>}
        <strong className="expense-item-amount">{money(expense.amount)}</strong>
      </div>
    </article>)}</div>}
    {!office && !loading && !result?.ledger?.data?.length && <p className="muted">{t("expense.empty")}</p>}
    {office && result?.ledger && <div className="expense-pagination"><button className="btn secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>{t("expense.previous")}</button><small>{page} / {result.ledger.last_page}</small><button className="btn secondary" type="button" disabled={page >= result.ledger.last_page || loading} onClick={() => setPage(page + 1)}>{t("expense.next")}</button></div>}
    {!office && result?.ledger && <div className="expense-scroll-footer" ref={scrollMarkerRef}>
      {moreError && <p className="auth-error" role="alert">{moreError}</p>}
      {loadingMore && <p className="muted" role="status">{t("common.loadingLiveData")}</p>}
      {hasMore && !loadingMore && <button className="btn secondary" disabled={busy || Boolean(form)} onClick={loadMore} type="button">{t(moreError ? "expense.retry" : "action.loadMore")}</button>}
      <small aria-live="polite">{t("list.showing", { showing: result.ledger.data.length, total: result.ledger.total })}</small>
    </div>}
  </section>;
}

function ExpenseEntryModal({ busy, error, form, onChange, onClose, onSubmit }) {
  const { t } = useI18n();
  const dialogRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog aria-labelledby={titleId} className="expense-entry-modal" ref={dialogRef} onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <form onSubmit={onSubmit} aria-busy={busy}>
        <div className="expense-entry-modal-header">
          <span className="rider-expense-shortcut-icon"><Icon name="wallet" size={18} /></span>
          <h2 id={titleId}>{t(form.id ? "expense.edit" : "expense.add")}</h2>
          <button aria-label={t("action.cancel")} className="icon-btn" disabled={busy} onClick={onClose} type="button"><Icon name="close" size={18} /></button>
        </div>
        <div className="expense-entry-modal-body">
          {error && <p className="auth-error" role="alert">{error}</p>}
          <fieldset className="split-fields" disabled={busy}>
            <label className="form-field"><span>{t("expense.date")}</span><input autoFocus type="date" required max={dateInputValue(new Date())} value={form.expense_date?.slice(0, 10)} onChange={(event) => onChange({ ...form, expense_date: event.target.value })} /></label>
            <label className="form-field"><span>{t("expense.category")}</span><select value={form.category} onChange={(event) => onChange({ ...form, category: event.target.value })}>{["fuel", "maintenance", "parking", "other"].map((key) => <option value={key} key={key}>{t(`expense.${key}`)}</option>)}</select></label>
            <label className="form-field"><span>{t("expense.amount")}</span><input type="number" min="0.01" max="999999999" step="0.01" required value={form.amount} onChange={(event) => onChange({ ...form, amount: event.target.value })} /></label>
            <label className="form-field expense-entry-description"><span>{t("expense.description")}</span><textarea rows={3} required maxLength={1000} value={form.description} onChange={(event) => onChange({ ...form, description: event.target.value })} /></label>
          </fieldset>
        </div>
        <div className="expense-entry-modal-actions">
          <button className="btn secondary" disabled={busy} onClick={onClose} type="button">{t("action.cancel")}</button>
          <button className="btn primary" disabled={busy} type="submit">{busy ? t("common.saving") : t("expense.submit")}</button>
        </div>
      </form>
    </dialog>
  );
}
