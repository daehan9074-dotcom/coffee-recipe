'use strict';
// 서버 통신: 대한님 구글 시트에 배포한 Apps Script 웹 앱(apps-script/Code.gs)
// 주소는 config.js 의 COFFEE_SERVER. 비어 있으면 로그인 화면에서 붙여넣은 주소(localStorage)를 쓴다.
// POST 는 text/plain 으로 보내 CORS 사전 요청을 피한다 (Apps Script 웹 앱의 일반적인 방식).

const Api = (() => {
  const URL_KEY = 'coffee-recipe-server';
  const isScriptUrl = url => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(url).trim());
  const url = () => (window.COFFEE_SERVER || localStorage.getItem(URL_KEY) || '').trim();
  const setUrl = u => localStorage.setItem(URL_KEY, u.trim());

  async function call(action, data = {}) {
    const u = url();
    if (!u) throw Object.assign(new Error('서버 주소가 아직 없어요'), { code: 'nourl' });
    let res;
    try {
      res = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action, ...data }) });
    } catch (e) { throw Object.assign(new Error('서버에 연결할 수 없어요 (인터넷 연결 확인)'), { code: 'net' }); }
    const text = await res.text();
    let d;
    try { d = JSON.parse(text); } catch (e) { throw Object.assign(new Error('서버 응답이 이상해요. 잠시 뒤 다시 시도해 주세요'), { code: 'bad' }); }
    if (!d.ok) throw Object.assign(new Error(d.error || '서버 오류'), { code: d.code || 'err' });
    return d;
  }
  async function ping(u) {
    const res = await fetch(`${u}?action=ping`);
    const d = await res.json();
    if (!d.ok || d.server !== 'coffee-v2') throw new Error('커피 레시피 서버 주소가 아니에요');
    return d;
  }

  return { isScriptUrl, url, setUrl, call, ping };
})();
