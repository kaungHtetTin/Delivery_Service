import { useCallback, useEffect, useRef, useState } from "react";
import { fetchRiderExpenses } from "../api";
import { useI18n } from "../i18n";
import { money } from "../utils";
import { Icon } from "../icons";
import { RiderExpenseLedger } from "./RiderExpenseLedger";

export function RiderCollectionDialog({ rider, onSave, close }) {
  const { t } = useI18n();
  const dialog = useRef(null);
  const requestKey = useRef(crypto.randomUUID());
  const [amount, setAmount] = useState(rider.cashHeld || 0);
  const [method, setMethod] = useState("cash");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState([]);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const load = useCallback(async () => {
    setLoading(true); setReady(false); setError("");
    try {
      const result = await fetchRiderExpenses({ office: true, riderId: rider._apiId, status: "approved", perPage: 100 });
      setRows(result.ledger.data); setSelected(result.ledger.data.map((expense) => expense.id)); setPending(Number(result.summary.pending || 0) > 0);
      setReady(true);
    } catch (failure) { setError(failure?.payload?.message || failure.message); }
    finally { setLoading(false); }
  }, [rider._apiId]);
  useEffect(() => { dialog.current.showModal(); load(); }, [load]);
  const included = rows.filter((expense) => selected.includes(expense.id));
  const deductionCents = included.reduce((sum, expense) => sum + Math.round(Number(expense.amount) * 100), 0);
  const netCents = Math.round(Number(amount || 0) * 100) - deductionCents;
  return <dialog className="split-order-dialog collection-dialog" ref={dialog} aria-label={t("expense.approveCollection")} onCancel={(event) => { if (saving || ledgerBusy) event.preventDefault(); else close(); }}>
    <div className="split-dialog-heading"><div><p className="eyebrow">{rider.name}</p><h2>{t("expense.approveCollection")}</h2></div><button className="icon-btn" aria-label={t("common.close")} onClick={close} disabled={saving || ledgerBusy} type="button"><Icon name="close" /></button></div>
    <div className="collection-dialog-body">
      <p>{t("expense.collectionHelp")}</p>
      <div className="expense-summary"><div><small>{t("expense.gross")}</small><strong>{money(amount)}</strong></div><div><small>{t("expense.deductions")}</small><strong>{money(deductionCents / 100)}</strong></div><div><small>{t("expense.net")}</small><strong>{money(netCents / 100)}</strong></div></div>
      <form onSubmit={async (event) => {
        event.preventDefault(); setSaving(true); setError("");
        try {
          await onSave({ amount, paymentMethod: method, note, expenseIds: selected, expenseVersions: Object.fromEntries(included.map((expense) => [expense.id, expense.version])), expectedNetAmount: netCents / 100, expectedCashHeld: rider.cashHeld, requestKey: requestKey.current });
          close();
        } catch (failure) { setError(Object.values(failure?.payload?.errors || {}).flat().join(" ") || failure?.payload?.message || failure.message); setSaving(false); }
      }}>
        <div className="split-fields"><label className="form-field"><span>{t("expense.gross")}</span><input type="number" min="0.01" max={rider.cashHeld} step="0.01" required disabled={saving} value={amount} onChange={(event) => setAmount(event.target.value)} /></label><label className="form-field"><span>{t("office.field.paymentMethod")}</span><select disabled={saving} value={method} onChange={(event) => setMethod(event.target.value)}>{["cash", "mobile_banking", "bank_transfer", "other"].map((key) => <option key={key} value={key}>{t(`office.paymentMethod.${key}`)}</option>)}</select></label></div>
        <p className="muted">{t("expense.selectHelp")}</p>
        {rows.map((expense) => <label className="expense-selection" key={expense.id}><input type="checkbox" disabled={saving || ledgerBusy} checked={selected.includes(expense.id)} onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, expense.id] : ids.filter((id) => id !== expense.id))} /><span>{expense.description}<small>{expense.expense_date?.slice(0, 10)} · {t(`expense.${expense.category}`)}</small></span><strong>{money(expense.amount)}</strong></label>)}
        <label className="form-field"><span>{t("office.field.settlementNote")}</span><textarea maxLength={1000} disabled={saving} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        {pending && <p className="auth-error">{t("expense.reviewPending")}</p>}
        {netCents < 0 && <p className="auth-error">{t("expense.tooMuch")}</p>}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button className="btn primary" disabled={saving || ledgerBusy || loading || pending || !ready || netCents < 0 || Number(amount) <= 0} type="submit">{saving ? t("common.saving") : `${t("expense.approveCollection")} · ${money(netCents / 100)}`}</button>
      </form>
      <hr className="expense-divider" />
      <RiderExpenseLedger office riderId={rider._apiId} onChanged={load} onBusy={setLedgerBusy} />
    </div>
  </dialog>;
}
