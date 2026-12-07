// Turkish or English: the visitor's choice, else the browser's language. Without JavaScript the page is Turkish.
(function () {
  var root = document.documentElement, saved = null;
  try { saved = localStorage.getItem('kaze-lang'); } catch (e) {}
  var lang = saved || ((navigator.language || 'tr').toLowerCase().indexOf('tr') === 0 ? 'tr' : 'en');
  function set(l) {
    lang = l; root.classList.toggle('en', l === 'en'); root.lang = l;
    var bs = document.querySelectorAll('[data-lang]');
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', String(bs[i].getAttribute('data-lang') === l));
    var t = document.querySelector('meta[name="title-' + l + '"]'); if (t) document.title = t.content;
  }
  set(lang);
  document.addEventListener('DOMContentLoaded', function () {
    set(lang);
    var bs = document.querySelectorAll('[data-lang]');
    for (var i = 0; i < bs.length; i++) bs[i].addEventListener('click', function (e) {
      var l = e.currentTarget.getAttribute('data-lang'); set(l);
      try { localStorage.setItem('kaze-lang', l); } catch (err) {}
    });
  });
})();
