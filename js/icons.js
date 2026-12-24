// Iconos en línea (trazo de 24×24).
const svg = (body, { fill = false, size = 24 } = {}) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" ${
    fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
  }>${body}</svg>`;

export const icon = {
  nav: (size) => svg('<path d="M21.4 3.1 3.9 10.2c-.9.4-.8 1.700.1 1.9l6.800 1.500 1.700 6.900c.2.9 1.500 1 1.900.1l7.200-17.400c.3-.8-.4-1.400-1.200-1.1z"/>', { fill: true, size }),
  gear: () => svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1A2 2 0 1 1 7 4.2l.1.1a1.7 1.7 0 0 0 2.900-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.900 1.2l.1-.1a2 2 0 1 1 2.800 2.800l-.1.1a1.7 1.7 0 0 0 1.200 2.900h.1a2 2 0 1 1 0 4h-.1a1.700 1.700 0 0 0-1.500 1z"/>', { size: 28 }),
  file: () => svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>', { size: 30 }),
  home: () => svg('<path d="M12 3 3 10.5V21h6v-6h6v6h6V10.5z"/>', { fill: true, size: 27 }),
  map: () => svg('<path d="M9 4 3 6.500v13.5l6-2.500 6 2.500 6-2.500V4l-6 2.500zM9 4v13.500M15 6.500V20"/>', { size: 27 }),
  shop: () => svg('<path d="M4 10v10h16V10M3 9l2-5h14l2 5c0 3-4.500 3-4.500 0 0 3-4.500 3-4.500 0 0 3-4.500 3-4.500 0C7.500 12 3 12 3 9zM9 20v-5h6v5"/>', { size: 27 }),
  truck: () => svg('<path d="M2 6h11v10H2zM13 9h5l3 4v3h-8"/><circle cx="6" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>', { size: 20 }),
  chevron: () => svg('<path d="m9 5 7 7-7 7"/>'),
  back: () => svg('<path d="m15 4-8 8 8 8"/>', { size: 30 }),
  share: () => svg('<path d="M12 15V3M8 7l4-4 4 4M7 11H5v10h14V11h-2"/>', { size: 28 }),
  grip: () => svg('<circle cx="8" cy="6" r="1.800"/><circle cx="16" cy="6" r="1.800"/><circle cx="8" cy="12" r="1.800"/><circle cx="16" cy="12" r="1.800"/><circle cx="8" cy="18" r="1.800"/><circle cx="16" cy="18" r="1.800"/>', { fill: true }),
  pin: () => svg('<path d="M12 2a8 8 0 0 0-8 8c0 5.500 8 12 8 12s8-6.500 8-12a8 8 0 0 0-8-8zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>', { fill: true, size: 26 }),
  phone: () => svg('<path d="M6.600 3 9.500 3.500l1 4.500-2.200 1.700a13 13 0 0 0 6 6l1.700-2.200 4.500 1 .5 2.900c0 2-1.600 3.600-3.600 3.500C9.500 20.300 3.700 14.500 3.100 6.600 3 4.600 4.600 3 6.600 3z"/>', { fill: true }),
  whatsapp: () => svg('<path d="M3 21l1.700-5A9 9 0 1 1 8 19.300z"/><path d="M8.800 8.200c.3-.7 1.200-.8 1.500-.2l.8 1.8-.8 1c.7 1.500 1.9 2.600 3.400 3.300l.9-.9 1.9.9c.3 1-.8 2-2 1.9-3.300-.4-6.500-3.700-6.600-6.300 0-.6.4-1.100.9-1.500z" fill="currentColor" stroke="none"/>', { size: 26 }),
  camera: () => svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.500"/>', { size: 30 }),
  plus: () => svg('<path d="M12 5v14M5 12h14"/>', { size: 20 }),
  target: () => svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="2" fill="currentColor"/>'),
};
