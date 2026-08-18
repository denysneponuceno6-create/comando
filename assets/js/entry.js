/* =========================================================
   ENTRY — ponto de entrada único do sistema (index.html).
   ---------------------------------------------------------
   Precisa ser um arquivo externo (não <script> inline no HTML)
   porque a política de segurança de conteúdo do backend
   (Content-Security-Policy: script-src 'self') bloqueia
   scripts inline sem nonce/hash — um <script> embutido direto
   no index.html simplesmente não seria executado pelo navegador.
   Sessão válida -> dashboard. Sem sessão -> tela de login.
   ========================================================= */
(function () {
  try {
    if (sessionStorage.getItem('comando_os_hint')) {
      window.location.replace('dashboard.html');
      return;
    }
  } catch (e) { /* sessionStorage indisponível (modo privado restrito, etc.) */ }
  window.location.replace('login.html');
})();
