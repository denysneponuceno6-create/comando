/* =========================================================
   GUARD — carregado de forma bloqueante no <head> de toda
   página interna, antes do <body> ser desenhado. Reduz o
   "flash" de conteúdo protegido para quem não está logado.
   ---------------------------------------------------------
   Isto é PURAMENTE UX: o valor checado aqui (comando_os_hint)
   não é um segredo nem prova nada — é só um marcador deixado
   pelo login bem-sucedido para decidir, instantaneamente, se
   vale a pena renderizar a tela antes mesmo de perguntar ao
   servidor. A autorização real acontece no backend a cada
   chamada de API (cookie de sessão HttpOnly) e é reconferida
   por APP_READY (ver auth.js) assim que a página carrega — se
   o servidor disser que não há sessão válida, a página redireciona
   para login.html mesmo que este marcador estivesse presente.
   ========================================================= */
(function () {
  try {
    if (!sessionStorage.getItem('comando_os_hint')) {
      window.location.replace('login.html');
    }
  } catch (e) {
    window.location.replace('login.html');
  }
})();
