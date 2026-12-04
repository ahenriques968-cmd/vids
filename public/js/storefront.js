(function (global) {
  var MASKED_PRODUCT_NAME = 'Digital Ebook';

  function normalizeOrigin(u) {
    try { return new URL(u).origin; } catch (e) { return ''; }
  }

  function pickMaskedName(custom) {
    if (custom && String(custom).trim()) return String(custom).trim();
    return MASKED_PRODUCT_NAME;
  }

  function ebooksSuccessUrl(ebooksOrigin, price, maskedName, displayTitle, videoId) {
    var origin = normalizeOrigin(String(ebooksOrigin || '').replace(/\/+$/, ''));
    if (!origin) return null;
    var p = new URLSearchParams();
    p.set('status', 'success');
    p.set('product_name', pickMaskedName(maskedName));
    if (displayTitle) p.set('display_title', String(displayTitle));
    p.set('amount', String(price));
    if (videoId) p.set('video_id', String(videoId));
    return origin + '/?' + p.toString();
  }

  // The main server forwards only the purchase identity to Secure.
  // Secure resolves the price and creates the Dodo checkout session.
  function checkoutUrl(ebooksOrigin, price, maskedName, displayTitle, videoId) {
    var id = String(videoId || '').trim();
    if (!id) return null;
    return '/api/checkout?' + new URLSearchParams({ video_id: id }).toString();
  }

  function bundleCheckoutUrl() {
    return '/api/checkout?bundle=true';
  }

  var GIFT_CARD_LINKS = [
    { amount: 25, url: 'https://www.g2a.com/binance-gift-card-25-usdt-key-i10000301475003' },
    { amount: 30, url: 'https://www.g2a.com/binance-gift-card-30-usdt-key-i10000301475007' },
    { amount: 35, url: 'https://www.g2a.com/binance-gift-card-35-usdt-key-i10000337768552' },
    { amount: 40, url: 'https://www.g2a.com/binance-gift-card-40-usdt-key-i10000301475065' },
    { amount: 45, url: 'https://www.g2a.com/binance-gift-card-45-usdt-key-i10000301475097' },
    { amount: 50, url: 'https://www.g2a.com/binance-gift-card-50-usdt-key-i10000301475002' },
    { amount: 55, url: 'https://www.g2a.com/binance-gift-card-55-usdt-key-i10000301475128' },
    { amount: 80, url: 'https://www.g2a.com/binance-gift-card-80-usdt-key-i10000301475062' },
    { amount: 90, url: 'https://www.g2a.com/binance-gift-card-90-usdt-key-i10000301475061' },
    { amount: 100, url: 'https://www.g2a.com/binance-gift-card-100-usdt-key-i10000301475001' }
  ];

  function giftCardLinksMarkup(className, price) {
    var links = GIFT_CARD_LINKS;
    if (price != null && Number.isFinite(Number(price))) {
      var amount = Number(price);
      links = GIFT_CARD_LINKS.filter(function (link) { return Math.abs(link.amount - amount) < 0.01; });
      if (!links.length) {
        return '<p class="gift-card-no-match">No exact gift card is available for $' + amount.toFixed(2) + ' USD. Contact support on Telegram before purchasing.</p>';
      }
    }
    return links.map(function (link) {
      return '<a class="' + className + '" href="' + link.url + '" target="_blank" rel="noopener noreferrer" aria-label="Buy ' + link.amount + ' USDT Gift Card"><span class="gift-card-denomination">' + link.amount + ' USDT</span><span class="gift-card-action">Buy Gift Card</span></a>';
    }).join('');
  }

  function giftCardTelegramUrl(item, username, code) {
    var contact = String(username || '').trim().replace(/^@/, '');
    var giftCode = String(code || '').trim();
    if (!contact || !item || !giftCode) return null;
    var message = 'Hi 👋\n' +
      'I want to redeem a Gift Card for this purchase:\n' +
      '📦 Content: ' + String(item.title || 'ALL CONTENT') + '\n' +
      '💰 Price: $' + (Number(item.price) || 0).toFixed(2) + ' USD\n' +
      '🎁 Gift Card reward: two free contents included.\n' +
      (item.id ? 'Reference: ' + String(item.id) + '\n' : '') +
      'Gift card code: ' + giftCode;
    return 'https://t.me/' + encodeURIComponent(contact) + '?text=' + encodeURIComponent(message);
  }

  function telegramSupportUrl(item, username) {
    var contact = String(username || '').trim().replace(/^@/, '');
    if (!contact || !item) return null;
    var price = Number(item.price) || 0;
    var message = [
      'Hi 👋',
      'I need help with this purchase:',
      '📦 Content: ' + String(item.title || 'All videos and folders'),
      '💰 Price: $' + price.toFixed(2) + ' USD',
      item.id ? 'Reference: ' + String(item.id) : '',
      'Please help me complete my purchase.'
    ].filter(Boolean).join('\n');
    return 'https://t.me/' + encodeURIComponent(contact) + '?text=' + encodeURIComponent(message);
  }

  var PAYMENT_METHODS = [
    { id: 'binance-gift-card', label: 'Gift Card', description: 'Buy a gift card and send your code', recommended: true,
      instructions: 'I would like to pay with a Gift Card. Please send me the instructions.',
      icon: '<path d="m12 3 4 4-4 4-4-4 4-4Zm0 10 4 4-4 4-4-4 4-4ZM3 12l3-3 3 3-3 3-3-3Zm12 0 3-3 3 3-3 3-3-3Z"/>' },
    { id: 'card', label: 'Card', description: 'Continue on Telegram temporarily',
      instructions: 'I would like to pay by card for this purchase. Please send me a secure card payment link.',
      icon: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/>' },
    { id: 'crypto', label: 'Crypto', description: 'Continue on Telegram',
      instructions: 'I would like to pay with cryptocurrency. Please send me the supported coins, network and payment instructions.',
      icon: '<circle cx="9" cy="9" r="6"/><path d="M14 8a6 6 0 1 1-6 6M7 7h4M9 5v8M7 11h4"/>' },
    { id: 'paypal', label: 'PayPal', description: 'Request PayPal payment on Telegram',
      instructions: 'I would like to pay with PayPal. Please send me the payment instructions.',
      icon: '<path d="M7 20H4l3-16h7c4 0 6 2 5 6-1 4-3 6-7 6H9l-2 4Zm3-7h3c2 0 3-1 4-3 .5-2-.5-3-3-3h-2l-2 6Z"/>' }
  ];

  function paymentMethodById(id) {
    return PAYMENT_METHODS.find(function (method) { return method.id === id; });
  }

  function telegramPaymentRequestUrl(item, username, methodId) {
    var contact = String(username || '').trim().replace(/^@/, '');
    var method = paymentMethodById(methodId);
    if (!item || !contact || !method) return null;
    var message = 'Hi 👋\n' +
      'I want to buy:\n' +
      '📦 Content: ' + String(item.title || 'ALL CONTENT') + '\n' +
      '💰 Price: $' + (Number(item.price) || 0).toFixed(2) + ' USD\n' +
      (item.id ? 'Reference: ' + String(item.id) + '\n' : '') +
      'Payment method: ' + method.label + '\n' + method.instructions;
    return 'https://t.me/' + encodeURIComponent(contact) + '?text=' + encodeURIComponent(message);
  }

  // Card payment requests are temporarily handled through Telegram.
  async function requestPaymentMethods(item, username, button, methodId, signal) {
    if (!item || item.is_free) return false;
    if (!paymentMethodById(methodId)) throw new Error('Please choose a payment method.');
    if (!setCheckoutProcessing(button)) return false;
    try {
      var contact = String(username || '').trim().replace(/^@/, '');
      if (!contact) {
        var response = await global.fetch('/api/site-brief', { signal: signal });
        if (!response.ok) throw new Error('Could not load payment contact.');
        contact = (await response.json()).telegram_username;
      }
      if (signal && signal.aborted) return false;
      var target = telegramPaymentRequestUrl(item, contact, methodId);
      if (!target) throw new Error('Payment support is temporarily unavailable. Please try again shortly.');
      global.location.assign(target);
      return true;
    } catch (error) {
      throw error;
    } finally {
      if (button) resetCheckoutProcessing(button);
    }
  }

  var activePaymentDialog = null;

  function choosePaymentMethod(item, username, button) {
    if (!item || item.is_free || (button && button.disabled) || (activePaymentDialog && activePaymentDialog.open)) return;
    var order = { id: item.id, title: item.title, price: item.price };
    var previousFocus = button || document.activeElement;
    var dialog = document.createElement('dialog');
    var pending = false, controller;
    dialog.className = 'payment-method-dialog';
    dialog.setAttribute('aria-labelledby', 'payment-method-heading');
    dialog.setAttribute('aria-describedby', 'payment-method-intro');
    dialog.innerHTML =
      '<button type="button" class="payment-method-close" aria-label="Close payment methods">×</button>' +
      '<p class="payment-method-eyebrow">Your order</p>' +
      '<h2 id="payment-method-heading">Choose payment method</h2>' +
      '<p id="payment-method-intro">Choose how you would like to pay.</p>' +
      '<div class="payment-method-summary"><strong class="payment-method-product"></strong><span class="payment-method-price"></span></div>' +
      '<div class="payment-method-options">' + PAYMENT_METHODS.map(function (method) {
        return '<button type="button" class="payment-method-option payment-method-' + method.id + '" data-payment-method="' + method.id + '">' +
          '<span class="payment-method-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + method.icon + '</svg></span>' +
          '<span class="payment-method-copy"><strong>' + method.label + (method.recommended ? '<span class="payment-method-recommended">Recommended</span>' : '') + '</strong><span>' + method.description + '</span></span>' +
          '<span class="payment-method-arrow" aria-hidden="true">›</span></button>';
      }).join('') + '</div>' +
      '<section class="payment-crypto-details" hidden aria-labelledby="payment-crypto-title">' +
        '<h3 id="payment-crypto-title">Pay with crypto</h3>' +
        '<p class="payment-crypto-status" role="status" aria-live="polite">Loading payment addresses…</p>' +
        '<div class="payment-crypto-wallets"></div>' +
        '<a class="payment-crypto-proof" href="#" target="_blank" rel="noopener" hidden>Send proof on Telegram</a>' +
        '<button type="button" class="payment-crypto-back">Back to payment methods</button>' +
      '</section>' +
      '<section class="payment-gift-card-details" hidden aria-labelledby="payment-gift-card-title">' +
        '<h3 id="payment-gift-card-title">Buy a Gift Card</h3>' +
        '<p class="payment-gift-card-help">Choose a Binance Gift Card amount, then paste its code below.</p>' +
        '<p class="payment-gift-card-reward">Gift Card offer: receive two free contents with your purchase.</p>' +
        '<div class="payment-gift-card-links">' + giftCardLinksMarkup('payment-gift-card-link', order.price) + '</div>' +
        '<form class="payment-gift-card-form">' +
          '<label for="payment-gift-card-code">Gift card code</label>' +
          '<input id="payment-gift-card-code" name="code" type="text" autocomplete="off" maxlength="512" required placeholder="Paste your code here">' +
          '<button type="submit" class="payment-gift-card-send">Send code on Telegram</button>' +
        '</form>' +
        '<button type="button" class="payment-crypto-back payment-gift-card-back">Back to payment methods</button>' +
      '</section>' +
      '<p class="payment-method-error" role="alert" hidden></p>' +
      '<p class="payment-method-note">Card payments are temporarily arranged on Telegram. Crypto, Gift Card and PayPal also continue on Telegram.</p>';
    dialog.querySelector('.payment-method-product').textContent = order.title || 'All folders/packs';
    dialog.querySelector('.payment-method-price').textContent = '$' + (Number(order.price) || 0).toFixed(2) + ' USD';
    var options = dialog.querySelectorAll('[data-payment-method]');
    function close() {
      if (controller) controller.abort();
      dialog.close();
    }
    dialog.querySelector('.payment-method-close').addEventListener('click', close);
    dialog.addEventListener('cancel', function () { if (controller) controller.abort(); });
    dialog.addEventListener('click', function (event) {
      if (event.target !== dialog) return;
      var bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    });
    dialog.addEventListener('close', function () {
      if (controller) controller.abort();
      dialog.remove();
      if (activePaymentDialog === dialog) activePaymentDialog = null;
      if (!activePaymentDialog || !activePaymentDialog.open) {
        document.body.classList.remove('payment-method-open');
        if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
      }
    });
    var methodList = dialog.querySelector('.payment-method-options');
    var cryptoDetails = dialog.querySelector('.payment-crypto-details');
    var giftCardDetails = dialog.querySelector('.payment-gift-card-details');
    var cryptoStatus = dialog.querySelector('.payment-crypto-status');
    var cryptoWalletList = dialog.querySelector('.payment-crypto-wallets');
    var cryptoProofLink = dialog.querySelector('.payment-crypto-proof');
    var error = dialog.querySelector('.payment-method-error');
    function returnToMethods() {
      cryptoDetails.hidden = true;
      giftCardDetails.hidden = true;
      methodList.hidden = false;
      error.hidden = true;
      dialog.querySelector('[data-payment-method="card"]').focus();
    }
    function openGiftCardPayment() {
      if (pending || !dialog.open) return;
      error.hidden = true;
      methodList.hidden = true;
      cryptoDetails.hidden = true;
      giftCardDetails.hidden = false;
      dialog.querySelector('#payment-gift-card-code').focus({ preventScroll: true });
    }
    async function openCryptoPayment(option) {
      if (pending || !dialog.open) return;
      pending = true;
      controller = new global.AbortController();
      error.hidden = true;
      methodList.hidden = true;
      cryptoDetails.hidden = false;
      cryptoStatus.textContent = 'Loading payment addresses…';
      cryptoWalletList.replaceChildren();
      cryptoProofLink.hidden = true;
      options.forEach(function (other) { other.disabled = true; });
      dialog.setAttribute('aria-busy', 'true');
      var useTelegramFallback = false;
      try {
        var response = await global.fetch('/api/site-brief', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Could not load payment details.');
        var brief = await response.json();
        var wallets = Array.isArray(brief.crypto_wallets) ? brief.crypto_wallets.filter(function (wallet) {
          return wallet && String(wallet.address || '').trim();
        }) : [];
        if (brief.telegram_username) username = String(brief.telegram_username).replace(/^@/, '').trim();
        if (!wallets.length) {
          useTelegramFallback = true;
          cryptoDetails.hidden = true;
          methodList.hidden = false;
        } else {
          cryptoStatus.textContent = 'Send the exact amount to one of these addresses. After payment, send your proof on Telegram.';
          wallets.forEach(function (wallet) {
            var row = document.createElement('div');
            row.className = 'payment-crypto-wallet';
            var title = document.createElement('strong');
            title.textContent = String(wallet.label || wallet.symbol || 'Crypto wallet');
            var address = document.createElement('code');
            address.textContent = String(wallet.address).trim();
            var copy = document.createElement('button');
            copy.type = 'button';
            copy.className = 'payment-crypto-copy';
            copy.textContent = 'Copy address';
            copy.addEventListener('click', function () { copyToClipboard(address.textContent, copy); });
            row.appendChild(title);
            row.appendChild(address);
            row.appendChild(copy);
            cryptoWalletList.appendChild(row);
          });
          cryptoProofLink.href = tgUrlCryptoProof(order, username, wallets);
          cryptoProofLink.hidden = false;
        }
      } catch (loadError) {
        if (!controller.signal.aborted) {
          cryptoStatus.textContent = 'Could not load crypto addresses. Please try again or contact support.';
          cryptoProofLink.href = telegramPaymentRequestUrl(order, username, 'crypto') || '#';
          cryptoProofLink.textContent = 'Ask for crypto payment details on Telegram';
          cryptoProofLink.hidden = false;
        }
      } finally {
        if (!controller.signal.aborted) {
          pending = false;
          options.forEach(function (other) { other.disabled = false; });
          dialog.removeAttribute('aria-busy');
        }
      }
      if (useTelegramFallback && dialog.open && !controller.signal.aborted) startSelectedMethod(option);
    }
    function startSelectedMethod(option) {
      if (pending || !dialog.open) return;
      pending = true;
      controller = new global.AbortController();
      error.hidden = true;
      // Keep the chosen option enabled until requestPaymentMethods marks it busy.
      options.forEach(function (other) { if (other !== option) other.disabled = true; });
      dialog.setAttribute('aria-busy', 'true');
      requestPaymentMethods(order, username, option, option.getAttribute('data-payment-method'), controller.signal)
        .then(function (result) {
          if (controller.signal.aborted) return;
          if (result) close();
          else {
            error.textContent = 'Could not continue. Please try again.';
            error.hidden = false;
          }
        })
        .catch(function () {
          if (!controller.signal.aborted && dialog.open) {
            error.textContent = 'Could not continue. Please try again shortly.';
            error.hidden = false;
          }
        }).finally(function () {
          pending = false;
          options.forEach(function (other) { other.disabled = false; });
          dialog.removeAttribute('aria-busy');
        });
    }
    dialog.querySelector('.payment-crypto-back').addEventListener('click', returnToMethods);
    dialog.querySelector('.payment-gift-card-back').addEventListener('click', returnToMethods);
    dialog.querySelector('.payment-gift-card-form').addEventListener('submit', async function (event) {
      event.preventDefault();
      if (pending || !dialog.open) return;
      var code = dialog.querySelector('#payment-gift-card-code').value.trim();
      if (!code) return;
      pending = true;
      controller = new global.AbortController();
      error.hidden = true;
      options.forEach(function (other) { other.disabled = true; });
      dialog.setAttribute('aria-busy', 'true');
      try {
        var contact = String(username || '').trim().replace(/^@/, '');
        if (!contact) {
          var response = await global.fetch('/api/site-brief', { cache: 'no-store', signal: controller.signal });
          if (!response.ok) throw new Error('Could not load payment support.');
          var brief = await response.json();
          contact = String(brief.telegram_username || '').trim().replace(/^@/, '');
          if (contact) username = contact;
        }
        if (controller.signal.aborted) return;
        var target = giftCardTelegramUrl(order, contact, code);
        if (!target) throw new Error('Gift Card support is unavailable.');
        global.location.assign(target);
      } catch (giftCardError) {
        if (!controller.signal.aborted) {
          error.textContent = 'Could not open Telegram. Please try again shortly.';
          error.hidden = false;
        }
      } finally {
        pending = false;
        options.forEach(function (other) { other.disabled = false; });
        dialog.removeAttribute('aria-busy');
      }
    });
    options.forEach(function (option) {
      option.addEventListener('click', function () {
        if (option.getAttribute('data-payment-method') === 'crypto') {
          openCryptoPayment(option);
          return;
        }
        if (option.getAttribute('data-payment-method') === 'binance-gift-card') {
          openGiftCardPayment();
          return;
        }
        startSelectedMethod(option);
      });
    });
    document.body.appendChild(dialog);
    try { dialog.showModal(); } catch (error) { dialog.remove(); throw error; }
    activePaymentDialog = dialog;
    document.body.classList.add('payment-method-open');
    options[0].focus({ preventScroll: true });
  }

  var processingButtons = [];

  function setCheckoutProcessing(button) {
    if (!button) return true;
    if (button.disabled) return false;
    processingButtons.push({ button: button, html: button.innerHTML });
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.classList.add('is-processing');
    button.textContent = 'Processing…';
    return true;
  }

  function resetCheckoutProcessing(button) {
    processingButtons = processingButtons.filter(function (entry) {
      if (button && entry.button !== button) return true;
      entry.button.innerHTML = entry.html;
      entry.button.disabled = false;
      entry.button.removeAttribute('aria-busy');
      entry.button.classList.remove('is-processing');
      return false;
    });
  }


  // Short notice shown before leaving for the secure checkout.
  var confirmOpen = false;
  function ensureConfirmStyles() {
    if (document.getElementById('checkout-confirm-style')) return;
    var st = document.createElement('style');
    st.id = 'checkout-confirm-style';
    st.textContent =
      '.cc-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.72);backdrop-filter:blur(4px)}' +
      '.cc-box{width:100%;max-width:360px;background:var(--surface,#1c1013);color:var(--text,#f5f5f7);border:1px solid var(--stroke-hover,rgba(255,255,255,.14));border-radius:14px;padding:1.4rem;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5)}' +
      '.cc-box h2{font-size:1.1rem;margin:0 0 .5rem;letter-spacing:-.01em}' +
      '.cc-box p{font-size:.88rem;color:var(--muted,#a5a7b1);margin:0 0 1.2rem;line-height:1.45}' +
      '.cc-actions{display:flex;gap:.6rem}' +
      '.cc-actions button{flex:1;padding:.7rem;border-radius:9px;font:inherit;font-weight:700;cursor:pointer;border:1px solid var(--stroke-hover,rgba(255,255,255,.14))}' +
      '.cc-cancel{background:transparent;color:var(--text,#f5f5f7)}' +
      '.cc-go{background:var(--primary,#ff1f3d);border-color:var(--primary,#ff1f3d)!important;color:#fff}' +
      '.cc-go:hover{background:var(--primary-hover,#d40f2c)}';
    document.head.appendChild(st);
  }

  function confirmCheckout(targetUrl, button) {
    if (!targetUrl || confirmOpen || (button && button.disabled)) return;
    if (!document.body) { if (setCheckoutProcessing(button)) global.location.assign(targetUrl); return; }
    ensureConfirmStyles();
    confirmOpen = true;
    var previousFocus = document.activeElement;
    var overlay = document.createElement('div');
    overlay.className = 'cc-overlay';
    overlay.innerHTML =
      '<div class="cc-box" role="dialog" aria-modal="true" aria-labelledby="cc-title" aria-describedby="cc-text">' +
        '<h2 id="cc-title">Going to secure checkout</h2>' +
        '<p id="cc-text">For your privacy, a discreet name is shown instead of the video title.</p>' +
        '<div class="cc-actions"><button type="button" class="cc-cancel">Cancel</button>' +
        '<button type="button" class="cc-go">Continue</button></div>' +
      '</div>';
    function close() {
      confirmOpen = false;
      document.removeEventListener('keydown', onKey);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (previousFocus && previousFocus.focus) previousFocus.focus();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    overlay.querySelector('.cc-cancel').addEventListener('click', close);
    overlay.querySelector('.cc-go').addEventListener('click', function () {
      close();
      if (setCheckoutProcessing(button)) global.location.assign(targetUrl);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    overlay.querySelector('.cc-go').focus();
  }

  if (global.addEventListener) {
    global.addEventListener('pageshow', function (event) {
      if (event.persisted) resetCheckoutProcessing();
    });
  }

  function watchUrl(videoId, preview) {
    var u = '/watch?id=' + encodeURIComponent(videoId || '');
    if (preview) u += '&preview=1';
    return u;
  }

  function shuffleVideos(videos) {
    var list = (videos || []).slice();
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var item = list[i];
      list[i] = list[j];
      list[j] = item;
    }
    return list;
  }

  function orderCatalogVideos(videos) {
    var list = (videos || []).slice();
    var featuredIndex = -1;
    var highestPrice = 0;
    list.forEach(function (video, index) {
      var price = Number(video && video.price);
      if (video && !video.is_free && Number.isFinite(price) && price > highestPrice) {
        highestPrice = price;
        featuredIndex = index;
      }
    });
    if (featuredIndex < 0) return shuffleVideos(list);
    var featured = list.splice(featuredIndex, 1)[0];
    return [featured].concat(shuffleVideos(list));
  }

  function formatDuration(d) {
    if (d == null || d === '') return '';
    if (typeof d === 'number' && !isNaN(d)) {
      var sec = Math.max(0, Math.round(Number(d)));
      var m = Math.floor(sec / 60), s = sec % 60;
      return m + 'min ' + s + 's';
    }
    var parts = String(d).split(':');
    if (parts.length === 2) {
      var mm = parseInt(parts[0], 10) || 0, ss = Math.round(parseFloat(parts[1]) || 0);
      return mm + 'min ' + ss + 's';
    }
    if (parts.length === 3) {
      var h = parseInt(parts[0], 10) || 0, mm2 = parseInt(parts[1], 10) || 0, ss2 = Math.round(parseFloat(parts[2]) || 0);
      return h + 'h ' + mm2 + 'm ' + ss2 + 's';
    }
    return String(d);
  }

  function formatViews(v) {
    v = Number(v) || 0;
    if (v < 1000) return v + ' views';
    if (v < 1e6) return (v / 1000).toFixed(1) + 'K views';
    return (v / 1e6).toFixed(1) + 'M views';
  }

  function formatDateRel(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    var ms = Date.now() - date.getTime();
    if (ms < 0) ms = 0;
    var sec = Math.floor(ms / 1000);
    var min = Math.floor(sec / 60);
    var hr = Math.floor(min / 60);
    var days = Math.floor(hr / 24);
    if (sec < 60) return 'Just now';
    if (min < 60) return min === 1 ? '1 minute ago' : min + ' minutes ago';
    if (hr < 24) return hr === 1 ? '1 hour ago' : hr + ' hours ago';
    if (days === 1) return 'Yesterday';
    if (days < 7) return days + ' days ago';
    if (days < 30) {
      var weeks = Math.floor(days / 7);
      return weeks === 1 ? '1 week ago' : weeks + ' weeks ago';
    }
    if (days < 365) {
      var months = Math.floor(days / 30);
      return months === 1 ? '1 month ago' : months + ' months ago';
    }
    var years = Math.floor(days / 365);
    return years === 1 ? '1 year ago' : years + ' years ago';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  }

  function escapeAttr(s) { return escapeHtml(s).replace(/'/g, '&#39;'); }

  var DEFAULT_POSTER_AT = 1;
  var POSTER_CONCURRENCY = 1;
  var POSTER_TIMEOUT_MS = 12000;
  var signedUrlCache = {};
  var posterImageCache = {};
  var posterJobs = [];
  var posterActive = 0;
  var posterPending = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var posterObserver = null;
  var posterScrollBound = false;
  var posterDbPromise = null;

  async function fetchSigned(fileKey, fresh) {
    if (!fileKey) return null;
    var cacheKey = String(fileKey).trim();
    if (signedUrlCache[cacheKey] && !fresh) return signedUrlCache[cacheKey];
    var r = await fetch('/api/signed-url?key=' + encodeURIComponent(cacheKey));
    if (!r.ok) return null;
    var j = await r.json();
    var url = j.success && j.url ? j.url : null;
    if (url) signedUrlCache[cacheKey] = url;
    return url;
  }

  function posterAtSeconds(v) {
    var n = Number(v && v.poster_at);
    return Number.isFinite(n) && n >= 0 ? n : DEFAULT_POSTER_AT;
  }

  function posterCacheKey(v, atSec) {
    var id = v && v.id != null ? String(v.id) : '';
    var at = atSec != null ? atSec : posterAtSeconds(v);
    var source = v && (v.wasabi_video_key || v.video_file_id || v.playback_url || v.public_video_url) || '';
    return id + '@' + at + '@' + String(source);
  }

  function openPosterDb() {
    if (posterDbPromise) return posterDbPromise;
    posterDbPromise = new Promise(function (resolve) {
      if (!global.indexedDB) return resolve(null);
      var request;
      try { request = global.indexedDB.open('videos-storefront-cache', 1); }
      catch (e) { return resolve(null); }
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains('posters')) db.createObjectStore('posters');
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { resolve(null); };
      request.onblocked = function () { resolve(null); };
    });
    return posterDbPromise;
  }

  async function readPersistentPoster(key) {
    var db = await openPosterDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var request = db.transaction('posters', 'readonly').objectStore('posters').get(key);
        request.onsuccess = function () { resolve(typeof request.result === 'string' ? request.result : null); };
        request.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }

  async function writePersistentPoster(key, dataUrl) {
    if (!key || !dataUrl || dataUrl.length > 180000) return;
    var db = await openPosterDb();
    if (!db) return;
    try { db.transaction('posters', 'readwrite').objectStore('posters').put(dataUrl, key); }
    catch (e) { /* browser storage may be full or unavailable */ }
  }

  function readSessionPoster(key) {
    try {
      return sessionStorage.getItem('vposter:' + key);
    } catch (e) {
      return null;
    }
  }

  function writeSessionPoster(key, dataUrl) {
    if (!key || !dataUrl || dataUrl.length > 180000) return;
    try {
      sessionStorage.setItem('vposter:' + key, dataUrl);
    } catch (e) { /* quota */ }
  }

  function unloadVideoEl(video) {
    if (!video) return;
    try { video.pause(); } catch (e) { /* ignore */ }
    video.removeAttribute('src');
    video.src = '';
    video.removeAttribute('poster');
    try { video.load(); } catch (e2) { /* ignore */ }
  }

  function capturePosterDataUrl(video) {
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    try {
      var maxW = 480;
      var w = video.videoWidth;
      var h = video.videoHeight;
      if (w > maxW) {
        h = Math.round(h * (maxW / w));
        w = maxW;
      }
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.72);
    } catch (e) {
      return null;
    }
  }

  function showPosterImage(container, src, lazy) {
    if (!container || !src) return null;
    var video = container.querySelector('video:not(.js-inline-player)');
    var img = container.querySelector('img.js-poster');
    if (!img) {
      img = document.createElement('img');
      img.className = 'js-poster';
      img.alt = '';
      img.decoding = 'async';
      img.setAttribute('aria-hidden', 'true');
      if (video && video.parentNode === container) container.insertBefore(img, video);
      else container.insertBefore(img, container.firstChild);
    }
    img.loading = lazy ? 'lazy' : 'eager';
    img.src = src;
    img.style.display = 'block';
    if (video) {
      video.style.display = 'none';
      unloadVideoEl(video);
    }
    return img;
  }

  function posterPriority(el) {
    if (!el || !el.getBoundingClientRect) return 1e9;
    var r = el.getBoundingClientRect();
    var vh = window.innerHeight || 800;
    if (r.bottom < -40) return 500000 + Math.round(r.top);
    if (r.top < vh + 80) return Math.round(r.top);
    return 100000 + Math.round(r.top);
  }

  function sortPosterJobs() {
    posterJobs.forEach(function (job) {
      job.priority = posterPriority(job.container);
    });
    posterJobs.sort(function (a, b) { return a.priority - b.priority; });
  }

  function bindPosterScroll() {
    if (posterScrollBound) return;
    posterScrollBound = true;
    var ticking = false;
    function onMove() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        ticking = false;
        if (posterJobs.length) sortPosterJobs();
      });
    }
    window.addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove, { passive: true });
  }

  function ensurePosterObserver() {
    if (posterObserver) return posterObserver;
    if (typeof IntersectionObserver === 'undefined') return null;
    posterObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var rec = posterPending ? posterPending.get(entry.target) : null;
        if (!rec) {
          posterObserver.unobserve(entry.target);
          return;
        }
        if (posterPending) posterPending.delete(entry.target);
        posterObserver.unobserve(entry.target);
        enqueuePosterJob(rec, false);
      });
      pumpPosterQueue();
    }, { root: null, rootMargin: '0px', threshold: 0.01 });
    return posterObserver;
  }

  function enqueuePosterJob(rec, autoPump) {
    if (!rec || !rec.container || !rec.container.isConnected) return;
    var exists = posterJobs.some(function (j) { return j.container === rec.container; });
    if (exists) return;
    rec.priority = posterPriority(rec.container);
    posterJobs.push(rec);
    bindPosterScroll();
    if (autoPump !== false) pumpPosterQueue();
  }

  function pumpPosterQueue() {
    sortPosterJobs();
    while (posterActive < POSTER_CONCURRENCY && posterJobs.length) {
      var job = posterJobs.shift();
      posterActive += 1;
      runPosterJob(job).then(function () {
        posterActive -= 1;
        pumpPosterQueue();
      }, function () {
        posterActive -= 1;
        pumpPosterQueue();
      });
    }
  }

  async function runPosterJob(job) {
    var container = job.container;
    var v = job.v;
    var opts = job.opts || {};
    if (!container || !container.isConnected || !v) return null;
    var at = opts.at != null ? opts.at : posterAtSeconds(v);
    var key = posterCacheKey(v, at);
    var cached = posterImageCache[key] || readSessionPoster(key);
    if (cached) {
      posterImageCache[key] = cached;
      var img = showPosterImage(container, cached);
      if (opts.onReady) opts.onReady(img);
      return img;
    }
    cached = await readPersistentPoster(key);
    if (cached && container.isConnected) {
      posterImageCache[key] = cached;
      var savedImg = showPosterImage(container, cached);
      if (opts.onReady) opts.onReady(savedImg);
      return savedImg;
    }
    // Uncached legacy covers must not spend mobile users' data on video downloads.
    var connection = global.navigator && global.navigator.connection;
    if (connection && (connection.saveData || /(^|-)2g$/.test(connection.effectiveType || ''))) {
      if (opts.onError) opts.onError(new Error('data-saving'));
      return null;
    }
    var url = opts.url || (await resolvePlaybackUrl(v));
    if (!url || !container.isConnected) {
      if (opts.onError) opts.onError(new Error('missing'));
      return null;
    }
    try {
      var el = await applyVideoPoster(container, url, at);
      var shown = container.querySelector('img.js-poster') || el;
      var data = shown && shown.tagName === 'IMG' ? shown.src : null;
      if (data && data.indexOf('data:image') === 0) {
        posterImageCache[key] = data;
        writeSessionPoster(key, data);
        writePersistentPoster(key, data);
      }
      if (opts.onReady) opts.onReady(shown);
      return shown;
    } catch (e) {
      if (opts.onError) opts.onError(e);
      return null;
    }
  }

  function applyVideoPoster(container, url, atSec) {
    return new Promise(function (resolve, reject) {
      if (!container || !url) {
        reject(new Error('missing'));
        return;
      }
      var video = container.querySelector('video:not(.js-inline-player)');
      if (!video) {
        video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('muted', '');
        video.setAttribute('aria-hidden', 'true');
        container.appendChild(video);
      }
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      var settled = false;
      var timer = setTimeout(function () { finish(false); }, POSTER_TIMEOUT_MS);
      function finish(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ok) {
          var data = capturePosterDataUrl(video);
          if (data) {
            var img = showPosterImage(container, data);
            resolve(img || video);
            return;
          }
          video.style.display = 'block';
          resolve(video);
        } else {
          unloadVideoEl(video);
          reject(new Error('poster'));
        }
      }
      video.onerror = function () { finish(false); };
      video.onseeked = function () {
        try { video.pause(); } catch (e) { /* ignore */ }
        finish(true);
      };
      video.onloadedmetadata = function () {
        var dur = video.duration;
        var t = Number(atSec);
        if (!Number.isFinite(t) || t < 0) t = DEFAULT_POSTER_AT;
        if (Number.isFinite(dur) && dur > 0) {
          t = Math.min(t, Math.max(0, dur - 0.05));
        }
        try {
          video.currentTime = t;
        } catch (e) {
          finish(false);
        }
      };
      var startAt = Number(atSec);
      if (!Number.isFinite(startAt) || startAt < 0) startAt = DEFAULT_POSTER_AT;
      var src = url;
      if (src.indexOf('#') < 0) src += '#t=' + startAt;
      video.src = src;
      video.load();
    });
  }

  function resetPosterHydration() {
    posterJobs = [];
    if (posterObserver) {
      posterObserver.disconnect();
      posterObserver = null;
    }
    posterPending = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  }

  async function hydrateVideoPoster(v, container, opts) {
    opts = opts || {};
    if (!v || !container) return null;
    // Prebuilt covers use one small image instead of downloading/decoding a video.
    if (v.poster_url && !opts.skipStatic) {
      var image = showPosterImage(container, v.poster_url, !opts.eager);
      return new Promise(function (resolve) {
        image.onload = function () { if (opts.onReady) opts.onReady(image); resolve(image); };
        image.onerror = function () {
          image.remove();
          resolve(hydrateVideoPoster(v, container, Object.assign({}, opts, { skipStatic: true })));
        };
        if (image.complete && image.naturalWidth) image.onload();
      });
    }
    var at = opts.at != null ? opts.at : posterAtSeconds(v);
    var key = posterCacheKey(v, at);
    var cached = posterImageCache[key] || readSessionPoster(key);
    if (cached) {
      posterImageCache[key] = cached;
      var img = showPosterImage(container, cached);
      if (opts.onReady) opts.onReady(img);
      return img;
    }
    var rec = { v: v, container: container, opts: opts };
    var observer = ensurePosterObserver();
    if (!observer) {
      enqueuePosterJob(rec);
      return null;
    }
    if (posterPending) posterPending.set(container, rec);
    observer.observe(container);
    return null;
  }

  function tgUrlForVideo(v, tgUser) {
    var price = Number(v.price) || 0;
    var priceLabel = Number.isInteger(price) ? String(price) : price.toFixed(2);
    var msg =
      'Hi 👋\n' +
      'I want to purchase:\n' +
      '📦 Content: ' + String(v.title || 'ALL CONTENT') + '\n' +
      '💰 Price: $' + priceLabel + '\n' +
      'Please send me the payment details.';
    var enc = encodeURIComponent(msg);
    if (tgUser) return 'https://t.me/' + tgUser + '?text=' + enc;
    return 'https://t.me/share/url?url=&text=' + enc;
  }

  function tgUrlCryptoProof(v, tgUser, wallets) {
    var lines = (wallets || []).map(function (w) {
      return '• ' + String(w.label || w.symbol || 'Wallet').toUpperCase() + ': ' + String(w.address || '');
    }).join('\n');
    var msg =
      'Hi, I want to pay with crypto.\n' +
      'Content: ' + String(v.title || 'Digital content') + '\n' +
      'Amount: $' + (Number(v.price) || 0).toFixed(2) + ' USD\n' +
      (v.id ? 'Reference: ' + String(v.id) + '\n' : '') +
      'Available addresses:\n' + lines + '\n\n' +
      'I have paid. I will attach my payment proof and transaction hash here. Please confirm my order.';
    var enc = encodeURIComponent(msg);
    var contact = String(tgUser || '').trim().replace(/^@/, '');
    if (contact) return 'https://t.me/' + encodeURIComponent(contact) + '?text=' + enc;
    return 'https://t.me/share/url?url=&text=' + enc;
  }

  function tgUrlPaymentSuccess(info, tgUser) {
    var lines = [
      '🎉 Payment successful!',
      '',
      '🎬 **Video:** ' + (info.displayTitle || info.product || 'Digital purchase'),
      info.amount ? '💰 **Amount:** $' + info.amount + ' USD' : '',
      info.orderId ? '🧾 **Order:** ' + info.orderId : '',
      info.videoId ? '🆔 **Reference:** ' + info.videoId : '',
      '',
      'Please send me access to the content. Thank you!'
    ].filter(Boolean).join('\n');
    var enc = encodeURIComponent(lines);
    if (tgUser) return 'https://t.me/' + tgUser + '?text=' + enc;
    return 'https://t.me/share/url?url=&text=' + enc;
  }

  function copyToClipboard(text, btn) {
    text = String(text || '');
    if (btn && !btn.getAttribute('data-label')) {
      btn.setAttribute('data-label', (btn.textContent || 'Copy').trim());
    }
    function done(ok) {
      if (!btn) return;
      btn.textContent = ok ? 'Copied' : 'Copy failed';
      setTimeout(function () {
        btn.textContent = btn.getAttribute('data-label') || 'Copy';
      }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }).catch(function () { done(false); });
      return;
    }
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      done(true);
    } catch (e) {
      done(false);
    }
  }

  function resolvePlaybackUrl(v, options) {
    if (v.public_video_url && /^https?:\/\//i.test(String(v.public_video_url).trim())) {
      return Promise.resolve(String(v.public_video_url).trim());
    }
    if (v.playback_url && /^https?:\/\//i.test(v.playback_url)) {
      return Promise.resolve(v.playback_url);
    }
    if (v.wasabi_video_key) return fetchSigned(v.wasabi_video_key, options && options.fresh);
    return Promise.resolve(null);
  }

  global.Storefront = {
    MASKED_PRODUCT_NAME: MASKED_PRODUCT_NAME,
    normalizeOrigin: normalizeOrigin,
    pickMaskedName: pickMaskedName,
    ebooksSuccessUrl: ebooksSuccessUrl,
    checkoutUrl: checkoutUrl,
    bundleCheckoutUrl: bundleCheckoutUrl,
    telegramSupportUrl: telegramSupportUrl,
    giftCardLinksMarkup: giftCardLinksMarkup,
    giftCardTelegramUrl: giftCardTelegramUrl,
    telegramPaymentRequestUrl: telegramPaymentRequestUrl,
    requestPaymentMethods: requestPaymentMethods,
    choosePaymentMethod: choosePaymentMethod,
    setCheckoutProcessing: setCheckoutProcessing,
    resetCheckoutProcessing: resetCheckoutProcessing,
    confirmCheckout: confirmCheckout,
    watchUrl: watchUrl,
    shuffleVideos: shuffleVideos,
    orderCatalogVideos: orderCatalogVideos,
    formatDuration: formatDuration,
    formatViews: formatViews,
    formatDateRel: formatDateRel,
    escapeHtml: escapeHtml,
    escapeAttr: escapeAttr,
    fetchSigned: fetchSigned,
    tgUrlForVideo: tgUrlForVideo,
    tgUrlCryptoProof: tgUrlCryptoProof,
    tgUrlPaymentSuccess: tgUrlPaymentSuccess,
    copyToClipboard: copyToClipboard,
    resolvePlaybackUrl: resolvePlaybackUrl,
    DEFAULT_POSTER_AT: DEFAULT_POSTER_AT,
    posterAtSeconds: posterAtSeconds,
    applyVideoPoster: applyVideoPoster,
    hydrateVideoPoster: hydrateVideoPoster,
    resetPosterHydration: resetPosterHydration
  };
})(typeof window !== 'undefined' ? window : this);
