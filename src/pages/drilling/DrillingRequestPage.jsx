// Заявка на технологическое бурение и резку: форма в стиле заявки на бетон.
// Режим правки (/drilling-request/:id/edit) — для возвращённой заявки: после
// сохранения правок она сразу уходит на новый круг согласования.
// Бэкенд и правила: server/drilling/. Числа проверяются так же, как на сервере.
import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import css from "../../ConcreteRequestPage.module.css";
import styles from "./Drilling.module.css";
import { Field, SelectField } from "../../components/RequestFormFields";
import DrillingNav from "./DrillingNav";
import { AttachmentGallery, AttachmentPicker, PendingFiles, toPending, uploadMany } from "./Attachments";
import { objectPositionOptions } from "../../data/constructionData";
import { createRequest, fetchMe, fetchRequest, localFileProblem, restartRequest, sanitizeNumber, todayIso, updateRequest } from "./drillingApi";

const OBJECTS = Object.keys(objectPositionOptions);
const MATERIALS = ["кирпич", "бетон"];
const WORKS = [{ value: "drill", label: "Бурение" }, { value: "cut", label: "Резка" }];

const emptyRow = () => ({ object: "", position: "", workType: "", material: "", diameterMm: "", thicknessCm: "", quantity: "", reason: "" });

// Последний выбранный объект и позиция запоминаем в браузере: новая заявка начинается с них,
// а новая строка — с объекта и позиции предыдущей строки (на одном объекте работ обычно много).
const LAST_KEY = "drillingLastPlace";
const readLastPlace = () => {
  try { return JSON.parse(localStorage.getItem(LAST_KEY)) || {}; } catch { return {}; }
};
const rememberPlace = (object, position) => {
  try { localStorage.setItem(LAST_KEY, JSON.stringify({ object, position })); } catch { /* без памяти браузера работаем как раньше */ }
};
const startRow = () => {
  const last = readLastPlace();
  const ok = last.object && (objectPositionOptions[last.object] || []).includes(last.position);
  return ok ? { ...emptyRow(), object: last.object, position: last.position } : emptyRow();
};

const INT_RE = /^\d+$/;
const DEC_RE = /^\d+([.,]\d)?$/;

// Ошибки строки: { поле: текст }.
function rowErrors(r) {
  const e = {};
  if (!r.object) e.object = "Выберите объект";
  if (!r.position) e.position = "Выберите позицию";
  if (!r.workType) e.workType = "Выберите вид работ";
  if (!r.material) e.material = "Выберите материал";
  if (!r.reason.trim()) e.reason = "Укажите причину / комментарий";
  const drill = r.workType === "drill";
  if (r.workType) {
    const ok = drill ? INT_RE.test(r.quantity) : DEC_RE.test(r.quantity);
    if (!ok || Number(r.quantity.replace(",", ".")) <= 0) e.quantity = drill ? "Целое число штук" : "Число, не больше одного знака после запятой";
    if (drill && !(INT_RE.test(r.diameterMm) && Number(r.diameterMm) > 0)) e.diameterMm = "Диаметр в мм, целое число";
    if (!drill && !(DEC_RE.test(r.thicknessCm) && Number(r.thicknessCm.replace(",", ".")) > 0)) e.thicknessCm = "Толщина в см, не больше одного знака после запятой";
  }
  return e;
}

const DrillingRequestPage = () => {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();
  const [rows, setRows] = useState(() => [editing ? emptyRow() : startRow()]);
  const [dueDate, setDueDate] = useState(""); // срок исполнения, ГГГГ-ММ-ДД
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(editing);
  const [submitBlock, setSubmitBlock] = useState(""); // почему подача недоступна (роль, нет карточки)
  const [pending, setPending] = useState([]); // выбранные, ещё не отправленные файлы: { file, rotate } (чертежи, фото)
  const [existing, setExisting] = useState([]); // уже приложенные (при правке возвращённой заявки)
  const [uploadInfo, setUploadInfo] = useState(""); // «Загружаю файл 2 из 5…»

  useEffect(() => {
    fetchMe().then((m) => setSubmitBlock(m.canSubmit ? "" : m.submitBlock || "")).catch(() => {});
  }, []);

  useEffect(() => {
    if (!editing) return;
    fetchRequest(id)
      .then((req) => {
        if (!req.permissions.edit) throw new Error("Эту заявку сейчас нельзя править");
        setExisting(req.attachments || []);
        setDueDate(req.dueDate && req.dueDate >= todayIso() ? req.dueDate : ""); // прошедший срок надо назначить заново
        setRows(req.items.map((i) => ({
          object: i.object, position: i.position, workType: i.workType, material: i.material,
          diameterMm: i.diameterMm == null ? "" : String(i.diameterMm),
          thicknessCm: i.thicknessCm == null ? "" : String(i.thicknessCm).replace(".", ","),
          quantity: String(i.quantity).replace(".", ","), reason: i.reason,
        })));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [editing, id]);

  const setField = (index, name, value) => setRows((cur) => cur.map((r, i) => {
    if (i !== index) return r;
    const next = { ...r, [name]: value };
    if (name === "object") next.position = "";
    if (name === "workType") { next.diameterMm = ""; next.thicknessCm = ""; next.quantity = ""; }
    return next;
  }));
  const setNumber = (index, name, value, integer) => setField(index, name, sanitizeNumber(value, integer));

  const dueError = !dueDate ? "Укажите срок исполнения" : dueDate < todayIso() ? "Срок не может быть в прошлом" : "";

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sending) return;
    setError("");
    if (rows.some((r) => Object.keys(rowErrors(r)).length) || dueError) {
      setShowErrors(true);
      setError("Проверьте поля, отмеченные красным.");
      return;
    }
    if (pending.some((it) => localFileProblem(it.file))) {
      setError("Среди файлов есть неподходящие — уберите их или замените.");
      return;
    }
    setSending(true);
    try {
      const lastRow = rows[rows.length - 1];
      rememberPlace(lastRow.object, lastRow.position);
      let req;
      if (editing) {
        await updateRequest(id, rows, dueDate);
        req = await restartRequest(id);
      } else {
        req = await createRequest(rows, dueDate);
      }
      // Заявка уже создана; файлы отправляем следом. Что не загрузилось — покажем на её странице, там можно повторить.
      const failed = pending.length ? await uploadMany(req.id, pending, (i, n) => setUploadInfo(`Загружаю файл ${i} из ${n}…`)) : [];
      navigate(`/drilling-requests/${req.id}`, { state: failed.length ? { uploadErrors: failed } : undefined });
    } catch (err) {
      setError(err.message);
      setSending(false);
    }
  };

  if (loading) return <div className={css.page}><div className={css.content}>Загрузка…</div></div>;

  return (
    <div className={css.page}>
      <div className={`${css.content} ${styles.formContent}`}>
        <DrillingNav />
        <h1 className={css.title}>{editing ? `Заявка № ${id}: правка` : "Заявка на бурение и резку"}</h1>
        {submitBlock && <div className={styles.error} role="alert">{submitBlock}</div>}
        <p className={css.legend}><span className={css.required} aria-hidden="true">*</span> — обязательное поле.</p>

        <form onSubmit={handleSubmit} noValidate className={styles.compactForm}>
          <section className={`${css.card} ${styles.dueCard}`} aria-label="Срок исполнения">
            <div className={css.cardHeader}><h2 className={css.cardTitle}>Срок исполнения</h2></div>
            <div className={css.group}>
              <Field label="Выполнить до" required htmlFor="dueDate" error={showErrors ? dueError : ""} errorId="dueDate-err">
                <input id="dueDate" type="date" className={`${css.input} ${showErrors && dueError ? css.inputError : ""}`} min={todayIso()}
                  value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
            </div>
          </section>

          {rows.map((row, index) => {
            const errs = showErrors ? rowErrors(row) : {};
            const drill = row.workType === "drill";
            const cut = row.workType === "cut";
            const idOf = (n) => `d${index}-${n}`;
            const inputCls = (n) => `${css.input} ${errs[n] ? css.inputError : ""}`;
            return (
              <section key={index} className={`${css.card} ${styles.rowCard}`}>
                <div className={css.cardHeader}>
                  <h2 className={css.cardTitle}>{rows.length > 1 ? `Строка ${index + 1}` : "Работы"}</h2>
                  {rows.length > 1 && (
                    <button type="button" className={css.removeBtn} onClick={() => setRows((cur) => cur.filter((_, i) => i !== index))}>Удалить</button>
                  )}
                </div>

                <div className={css.group}>
                  <div className={styles.gridTwo}>
                    <SelectField label="Объект" name="object" id={idOf("object")} required options={OBJECTS} value={row.object}
                      onChange={(e) => setField(index, "object", e.target.value)} error={errs.object} />
                    <SelectField label="Позиция" name="position" id={idOf("position")} required options={objectPositionOptions[row.object] || []}
                      value={row.position} onChange={(e) => setField(index, "position", e.target.value)}
                      isDisabled={!row.object} disabledHint="Сначала выберите объект" error={errs.position} />
                  </div>
                </div>

                <div className={`${css.group} ${styles.workGroup}`}>
                  <div className={styles.gridWork}>
                    <SelectField label="Вид работ" name="workType" id={idOf("workType")} required options={WORKS.map((w) => w.label)}
                      value={WORKS.find((w) => w.value === row.workType)?.label || ""}
                      onChange={(e) => setField(index, "workType", WORKS.find((w) => w.label === e.target.value)?.value || "")} error={errs.workType} />
                    <SelectField label="Материал" name="material" id={idOf("material")} required options={MATERIALS} value={row.material}
                      onChange={(e) => setField(index, "material", e.target.value)} error={errs.material} />
                  </div>
                </div>

                {(drill || cut) && (
                  <div className={`${css.group} ${styles.workGroup}`}>
                    <div className={styles.gridWork}>
                      {drill && (
                        <Field label="Диаметр, мм" required htmlFor={idOf("diameterMm")} error={errs.diameterMm} errorId={`${idOf("diameterMm")}-err`}>
                          <input id={idOf("diameterMm")} className={inputCls("diameterMm")} inputMode="numeric" autoComplete="off"
                            value={row.diameterMm} onChange={(e) => setNumber(index, "diameterMm", e.target.value, true)} placeholder="Например, 100" />
                        </Field>
                      )}
                      {cut && (
                        <Field label="Толщина реза, см" required htmlFor={idOf("thicknessCm")} error={errs.thicknessCm} errorId={`${idOf("thicknessCm")}-err`}>
                          <input id={idOf("thicknessCm")} className={inputCls("thicknessCm")} inputMode="decimal" autoComplete="off"
                            value={row.thicknessCm} onChange={(e) => setNumber(index, "thicknessCm", e.target.value, false)} placeholder="Например, 20,5" />
                        </Field>
                      )}
                      <Field label={drill ? "Количество, шт" : "Длина реза, м.п."} required htmlFor={idOf("quantity")} error={errs.quantity} errorId={`${idOf("quantity")}-err`}>
                        <input id={idOf("quantity")} className={inputCls("quantity")} inputMode={drill ? "numeric" : "decimal"} autoComplete="off"
                          value={row.quantity} onChange={(e) => setNumber(index, "quantity", e.target.value, drill)}
                          placeholder={drill ? "Например, 12" : "Например, 11,5"} />
                      </Field>
                    </div>
                  </div>
                )}

                <div className={css.group}>
                  <Field label="Причина / комментарий" required htmlFor={idOf("reason")} error={errs.reason} errorId={`${idOf("reason")}-err`}>
                    <textarea id={idOf("reason")} className={`${css.textarea} ${errs.reason ? css.inputError : ""}`} rows={2} maxLength={500} value={row.reason}
                      onChange={(e) => setField(index, "reason", e.target.value)} placeholder="Например: для ливневой канализации, отсутствует в проекте" />
                  </Field>
                </div>
              </section>
            );
          })}

          <button
            type="button"
            className={css.addBtn}
            onClick={() => setRows((cur) => {
              const prev = cur[cur.length - 1];
              // новая строка начинается с объекта и позиции предыдущей — их не нужно выбирать заново
              return [...cur, { ...emptyRow(), object: prev.object, position: prev.position }];
            })}
          >
            + Добавить строку
          </button>

          <section className={`${css.card} ${styles.filesCard}`} aria-label="Чертежи и фото">
            <div className={css.cardHeader}><h2 className={css.cardTitle}>Чертежи и фото</h2></div>
            <p className={styles.hint}>
              PDF или картинки (JPEG, PNG, WebP), до 15 файлов, каждый до 15 МБ. Необязательно. Фото с телефона сжимаются автоматически;
              если снимок получился боком, поверните его кнопками ⟲ ⟳ до отправки.
            </p>
            {editing && (
              <AttachmentGallery requestId={id} attachments={existing} canEdit onChanged={(v) => setExisting(v.attachments)} onError={setError} />
            )}
            <AttachmentPicker disabled={sending} onFiles={(files) => setPending((cur) => [...cur, ...toPending(files)].slice(0, 15))} />
            <PendingFiles
              items={pending}
              disabled={sending}
              onRotate={(i, d) => setPending((cur) => cur.map((it, k) => (k === i ? { ...it, rotate: it.rotate + d } : it)))}
              onRemove={(i) => setPending((cur) => cur.filter((_, k) => k !== i))}
            />
          </section>

          {error && <div className={styles.error} role="alert">{error}</div>}

          <div className={`${css.actions} ${styles.formActions}`}>
            {/* в новой вкладке — чтобы не потерять уже заполненную форму */}
            <a className={styles.guideLink} href="/drilling-request/guide" target="_blank" rel="noreferrer">Как заполнить заявку — пошаговая инструкция</a>
            <button type="submit" className={css.btnPrimary} disabled={sending || !!submitBlock}>
              {sending ? (uploadInfo || "Отправка…") : editing ? "Сохранить и отправить заново" : "Отправить заявку"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DrillingRequestPage;
