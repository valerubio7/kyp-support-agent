// Estado de las acciones del panel sin DOM: guarda de "en curso", cierre de un caso y respuestas viejas. Se prueba con bun:test.

/** Una acción por clave (`<caso>:<acción>`) a la vez: una segunda llamada en vuelo se ignora (doble clic, tecla mantenida). */
export function guard() {
  const live = new Set<string>();
  return {
    busy: (k: string) => live.has(k),
    async run<T>(k: string, fn: () => Promise<T>): Promise<T | undefined> {
      if (live.has(k)) return undefined;
      live.add(k);
      try { return await fn(); } finally { live.delete(k); }
    },
  };
}

/** Token de "el último pedido": `next()` invalida los anteriores. */
export function latest() {
  let n = 0;
  return { next: () => ++n, cur: () => n, ok: (t: number) => t === n };
}

/** Marca el caso para el que se mandó el pedido (con la versión mandada). Solo hay que navegar si ese caso sigue abierto. */
export function settle(st: { handled: Record<number, number | null>; curId: number | null }, caseId: number, planVersion: number | null) {
  st.handled[caseId] = planVersion;
  return { navigate: st.curId === caseId };
}

/** Refresca el detalle abierto. Se descarta la respuesta si el caso o el token cambiaron, o si el plan es otro (eso lo avisa el cartel). */
export async function refreshDetail<D extends { case: { id: number }; plan: { version: number } | null }>(
  st: { curId: number | null; detail: D | null },
  tok: ReturnType<typeof latest>,
  fetchDetail: (id: number) => Promise<D>,
) {
  const id = st.curId, t = tok.cur(), before = st.detail;
  if (id === null || !before) return;
  const fresh = await fetchDetail(id);
  if (st.curId !== id || !tok.ok(t) || fresh.case.id !== id || fresh.plan?.version !== before.plan?.version) return;
  st.detail = fresh;
}
