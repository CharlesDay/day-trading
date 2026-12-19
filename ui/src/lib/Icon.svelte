<script>
  let { name = 'activity', size = 20, ...rest } = $props();
  const paths = {
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    journal: 'M5 3h14v18H5z M8 7h8 M8 11h8 M8 15h5',
    orders: 'M4 6h16 M4 12h16 M4 18h10 M17 16l3 2-3 2',
    signal: 'M3 12h4l3-8 4 16 3-8h4',
    shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6',
    refresh: 'M20 7v5h-5 M4 17v-5h5 M6 6a8 8 0 0 1 13 2 M18 18A8 8 0 0 1 5 16',
    plus: 'M12 5v14 M5 12h14',
    play: 'M8 4l12 8-12 8z',
    pause: 'M8 5v14 M16 5v14',
    stop: 'M7 3h10l4 4v10l-4 4H7l-4-4V7z M12 7v6 M12 16v1',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',
    chevron: 'M9 5l7 7-7 7',
    down: 'M6 9l6 6 6-6',
    close: 'M6 6l12 12 M18 6L6 18',
    check: 'M5 12l4 4L19 6',
    info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 11v6 M12 7v1',
    wallet: 'M4 5h15v15H4z M4 8h15 M15 12h6v5h-6z',
    download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
    search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6',
    code: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
    trend: 'M3 17l6-6 4 4 8-11 M15 4h6v6',
    news: 'M4 4h14v16H6a2 2 0 0 1-2-2z M18 8h2v10a2 2 0 0 1-2 2 M7 8h8 M7 12h8 M7 16h5',
  };
</script>
<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...rest}><path d={paths[name] ?? paths.signal}/></svg>
