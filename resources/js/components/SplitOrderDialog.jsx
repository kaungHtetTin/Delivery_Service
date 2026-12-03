import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { useI18n } from "../i18n";

export function canSplitOrder(order) {
  return ["pending", "approved", "rider_assigned", "rider_accepted", "going_to_pickup", "arrived_at_pickup", "picked_up", "going_to_delivery", "arrived_at_delivery"].includes(order.status) && order.canSplit !== false;
}

export function SplitOrderDialog({ order, onSplit, close }) {
  const { t } = useI18n();
  const dialog = useRef(null);
  const requestKey = useRef(crypto.randomUUID());
  const blank = () => ({ receiver_name: "", receiver_phone: "", receiver_address: "", product_name: order.product || "", quantity: 1, product_value: 0, delivery_fee: 0, product_payment_method: "already_paid", cod_amount: 0 });
  const [deliveries, setDeliveries] = useState(() => [{ ...blank(), receiver_name: order.receiver || "", receiver_phone: order.receiverPhone || "", receiver_address: order.destination || "", quantity: order.quantity || 1, product_value: order.productValue || 0, delivery_fee: order.fee || 0, product_payment_method: order.codEnabled ? "rider_collects" : "already_paid", cod_amount: order.cod || 0 }, blank()]);
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current.showModal(); }, []);
  const update = (index, key, value) => setDeliveries((rows) => rows.map((row, i) => i === index ? { ...row, [key]: value } : row));
  const fields = [["receiver_name", "split.receiver", "text"], ["receiver_phone", "split.phone", "tel"], ["receiver_address", "split.address", "textarea"], ["product_name", "split.package", "text"], ["quantity", "split.quantity", "number"], ["product_value", "split.value", "number"], ["delivery_fee", "split.fee", "number"]];
  const submit = async (event) => {
    event.preventDefault();
    if (!review) { setReview(true); return; }
    setSaving(true); setError("");
    try {
      await onSplit(order, { request_key: requestKey.current, expected_status: order.status, expected_split_version: order.splitVersion || 0, deliveries: deliveries.map((row) => ({ ...row, quantity: Number(row.quantity), product_value: Number(row.product_value), delivery_fee: Number(row.delivery_fee), cod_amount: row.product_payment_method === "rider_collects" ? Number(row.cod_amount) : 0 })) });
      close();
    } catch (failure) { setError(failure?.payload?.message || failure.message); setSaving(false); }
  };
  return (
    <dialog className="split-order-dialog" ref={dialog} aria-label={t("split.title")} onCancel={(event) => { if (saving) event.preventDefault(); else close(); }}>
      <form onSubmit={submit}>
        <div className="split-dialog-heading"><div><p className="eyebrow">{order.id}</p><h2>{t("split.title")}</h2></div><button aria-label={t("common.close")} className="icon-btn" disabled={saving} onClick={close} type="button"><Icon name="close" /></button></div>
        <div className="split-dialog-body">
          <p>{t("split.help")}</p><p className="split-pickup"><strong>{t("split.pickup")}</strong> {order.pickupContact} · {order.pickup}</p>
          {deliveries.map((row, index) => <section className="split-destination" key={index}>
            <div className="card-row"><h3>{t("split.destination")} {index + 1} {index === 0 && <small>({t("split.original")})</small>}</h3>{!review && deliveries.length > 2 && index > 0 && <button className="icon-btn small" type="button" aria-label={`${t("split.remove")} ${index + 1}`} onClick={() => setDeliveries((rows) => rows.filter((_, i) => i !== index))}><Icon name="close" size={14} /></button>}</div>
            {review ? <div className="split-review"><strong>{row.receiver_name} · {row.receiver_phone}</strong><p>{row.receiver_address}</p><p>{row.product_name} × {row.quantity}</p><p>{t("split.fee")}: {row.delivery_fee} · {t("split.cod")}: {row.product_payment_method === "rider_collects" ? row.cod_amount : 0} · {t("split.value")}: {row.product_value}</p></div> : <div className="split-fields">
              {fields.map(([key, label, type]) => <label className={`form-field ${key === "receiver_address" ? "span-2" : ""}`} key={key}><span>{t(label)}</span>{type === "textarea" ? <textarea aria-label={t(label)} required maxLength={1000} value={row[key]} onChange={(event) => update(index, key, event.target.value)} /> : <input aria-label={t(label)} type={type} required={["receiver_phone", "quantity", "product_value", "delivery_fee"].includes(key)} min={key === "quantity" ? 1 : type === "number" ? 0 : undefined} step={key === "quantity" ? 1 : type === "number" ? "0.01" : undefined} maxLength={key === "receiver_phone" ? 30 : 255} value={row[key]} onChange={(event) => update(index, key, event.target.value)} />}</label>)}
              <label className="form-field"><span>{t("split.cod")}</span><select aria-label={t("split.cod")} value={row.product_payment_method} onChange={(event) => update(index, "product_payment_method", event.target.value)}><option value="already_paid">{t("split.paid")}</option><option value="rider_collects">{t("split.collect")}</option></select></label>
              {row.product_payment_method === "rider_collects" && <label className="form-field"><span>{t("split.cod")}</span><input aria-label={t("split.cod")} type="number" required min="0" step="0.01" value={row.cod_amount} onChange={(event) => update(index, "cod_amount", event.target.value)} /></label>}
            </div>}
          </section>)}
          {!review && deliveries.length < 20 && <button className="btn secondary" type="button" onClick={() => setDeliveries((rows) => [...rows, blank()])}><Icon name="plus" size={14} />{t("split.add")}</button>}
          {error && <p className="auth-error" role="alert">{error}</p>}
        </div>
        <div className="split-dialog-actions">{review && <button className="btn secondary" disabled={saving} type="button" onClick={() => { requestKey.current = crypto.randomUUID(); setReview(false); }}>{t("split.edit")}</button>}<button className="btn primary" disabled={saving} type="submit">{saving ? t("common.saving") : t(review ? "split.confirm" : "split.review")}</button></div>
      </form>
    </dialog>
  );
}
