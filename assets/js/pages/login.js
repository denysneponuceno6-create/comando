(async function () {
  // se já existe sessão válida no servidor, pula direto para o dashboard
  const authenticated = await APP_READY;
  if (authenticated) {
    window.location.replace('dashboard.html');
    return;
  }

  document.getElementById('brandMark').innerHTML = icon('shield', 'icon-lg');

  const statsEl = document.getElementById('loginStats');
  if (statsEl) statsEl.remove(); // números reais só existem após autenticar — sem dado público a mostrar aqui

  document.getElementById('emailIconWrap').innerHTML = `${icon('mail')}<input class="input" type="email" id="email" name="email" placeholder="voce@comando.com" required>`;
  document.getElementById('passIconWrap').innerHTML = `${icon('lock')}<input class="input" type="password" id="password" name="password" placeholder="••••••••" required>`;

  const form = document.getElementById('loginForm');
  const errBox = document.getElementById('loginError');
  const submitBtn = document.getElementById('submitBtn');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.classList.remove('show');
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;

    submitBtn.textContent = 'Entrando…';
    submitBtn.disabled = true;

    const result = await Auth.login(email, password);
    if (!result.ok) {
      errBox.innerHTML = `${icon('alert')}<span>${esc(result.error)}</span>`;
      errBox.classList.add('show');
      submitBtn.textContent = 'Entrar';
      submitBtn.disabled = false;
      return;
    }
    window.location.href = 'dashboard.html';
  });

  document.getElementById('forgotBtn').addEventListener('click', (e) => {
    e.preventDefault();
    toast('Fale com um administrador para redefinir sua senha.', 'info');
  });
})();
