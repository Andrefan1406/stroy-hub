// Кнопка «Скачать список замечаний (Excel)» в предупреждении о блокировке
// заявок из-за PlanRadar (главная и страница формы, см. PlanradarGuard.jsx):
// чтобы человек сразу видел, что именно и где нужно закрыть. Файл собирает
// бэкенд (server/planradarMyOverdue.js) — с фото это занимает от секунд до
// нескольких минут (лимит API PlanRadar), поэтому задача фоновая и опрашивается.
import React, { useEffect, useRef, useState } from 'react';
import { startOverdueExport, fetchOverdueExport, downloadOverdueExport } from '../planradarGate';

const POLL_MS = 3000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function progressText(job) {
  if (job.status === 'queued') return 'Ждём очереди — перед вами другая выгрузка…';
  const { done = 0, total = 0, current } = job.progress || {};
  const step = total ? `объект ${Math.min(done + 1, total)} из ${total}` : '';
  return ['Готовим файл', [step, current].filter(Boolean).join(' — ')].filter(Boolean).join(': ') + '…';
}

// className/style — внешний вид кнопки, statusClassName/statusStyle — строки
// состояния под ней: на главной и на странице формы они разные.
const PlanradarOverdueDownload = ({ className, style, statusClassName, statusStyle }) => {
  const [state, setState] = useState({ phase: 'idle', text: '' });
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const update = (next) => {
    if (aliveRef.current) setState(next);
  };

  const run = async () => {
    update({ phase: 'working', text: 'Готовим файл…' });
    try {
      let job = await startOverdueExport();
      while (aliveRef.current && (job.status === 'queued' || job.status === 'running')) {
        update({ phase: 'working', text: progressText(job) });
        await sleep(POLL_MS);
        job = await fetchOverdueExport(job.id);
      }
      if (!aliveRef.current) return;
      if (job.status === 'error') throw new Error(job.error || 'Не удалось подготовить файл');
      if (!job.hasFile) {
        update({ phase: 'empty', text: 'Просроченных замечаний сейчас нет — возможно, их только что закрыли. Блокировка снимется при следующей проверке (раз в час).' });
        return;
      }
      await downloadOverdueExport(job.id, job.filename);
      update({
        phase: 'done',
        text: job.errors?.length
          ? 'Файл скачан, но часть объектов PlanRadar не ответила — они перечислены на листе «Ошибки».'
          : 'Файл скачан.',
      });
    } catch (err) {
      console.error('Не удалось скачать список замечаний PlanRadar:', err);
      update({ phase: 'error', text: `Не удалось скачать список: ${err.message}` });
    }
  };

  const working = state.phase === 'working';
  return (
    <>
      <button type="button" className={className} style={style} onClick={run} disabled={working} aria-busy={working}>
        {working ? 'Готовим файл…' : 'Скачать список замечаний (Excel)'}
      </button>
      {/* Живой регион на странице всегда, текст попадает в него по ходу — иначе скринридер не озвучит */}
      <span role="status" className={statusClassName} style={statusStyle}>{state.text}</span>
    </>
  );
};

export default PlanradarOverdueDownload;
