// Independente do módulo principal: indica falha de importação/inicialização do portal.
(() => {
  const recover = () => {
    if (document.documentElement.dataset.clientPortalBooted === 'true') return;
    const message = document.getElementById('clientError');
    const retry = document.getElementById('clientBootReload');
    const description = document.getElementById('clientDescription');
    if (!message || !retry) return;
    message.textContent = 'Não foi possível abrir o portal nesta tentativa. Atualize a página para tentar novamente.';
    message.hidden = false;
    if (description) description.textContent = 'Falha ao iniciar a interface.';
    retry.hidden = false;
    retry.addEventListener('click', () => window.location.reload(), { once: true });
  };
  window.setTimeout(recover, 10000);
})();
