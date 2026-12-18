/**
 * Measurement modes, picked from the URL so a benchmark can load each variant
 * without a rebuild:
 *
 *   /                          worker parsing + virtualized table (the app)
 *   /?baseline                 parse, sort and filter on the main thread
 *   /?render=plain             render every row, no virtualization
 *   /?baseline&render=plain    both: the fully naive version
 */
export interface Mode {
  thread: 'worker' | 'main'
  render: 'virtual' | 'plain'
}

export function readMode(search: string): Mode {
  const params = new URLSearchParams(search)
  const baseline = params.get('baseline')
  return {
    thread: baseline !== null && baseline !== '0' && baseline !== 'false' ? 'main' : 'worker',
    render: params.get('render') === 'plain' ? 'plain' : 'virtual',
  }
}

export const isBaseline = (m: Mode) => m.thread === 'main' || m.render === 'plain'
