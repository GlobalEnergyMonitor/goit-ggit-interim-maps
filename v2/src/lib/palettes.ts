// Shared colourings. Kept free of runtime imports so map configs (also read by the Node prep script)
// can import it.

/** interim-maps site default status colours (site-config.js), shelved/cancelled in their lighter shades */
export const SITE_STATUS_COLORS: Record<string, string> = {
  operating: '#4c9d4f',
  construction: '#fdda0d',
  'pre-construction': '#fd7e14',
  announced: '#c74a48',
  retired: '#8f8f8e',
  cancelled: '#e0e0e0',
  shelved: '#74add1',
  mothballed: '#5c62cf',
};

/** facet order for the usual power-plant statuses */
export const STATUS_ORDER = ['operating', 'construction', 'pre-construction', 'announced', 'retired', 'cancelled', 'shelved', 'mothballed'];
