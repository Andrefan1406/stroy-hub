// Какие карточки заявок показывать в личном кабинете: «Мои заявки» — если у человека есть
// хоть одна заявка из форм; бурение и резка — если есть хоть одна заявка, которую он видит.
// Пока сервер не ответил — loading; если проверка не удалась — карточка показывается
// (fail-open, как у gate-проверок): сбой бэкенда не должен лишать доступа к разделу.
import { useEffect, useState } from "react";
import { fetchMyRequests } from "../utils/myRequestsApi";
import { fetchHasRequests } from "./drilling/drillingApi";

export default function useRequestCards() {
  const [state, setState] = useState({ loading: true, mine: true, drilling: true });
  useEffect(() => {
    let alive = true;
    Promise.all([
      fetchMyRequests().then((d) => d.current.length + d.history.length > 0).catch(() => true),
      fetchHasRequests().catch(() => true),
    ]).then(([mine, drilling]) => alive && setState({ loading: false, mine, drilling }));
    return () => { alive = false; };
  }, []);
  return state;
}
