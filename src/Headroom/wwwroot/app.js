import { createApp } from './vue.js';
import { summarizeUsage, isAccountLoading, accountIdentity, historyBinding, isFresh, fullResets } from './usage-totals.js';
import { historySeries, plotHistory, historyColor } from './usage-history.js';
import { themes, resolveTheme } from './appearance.js';
import { afterFirstPaint } from './startup.js';
import { recommendUsage } from './usage-priority.js';
import { ForecastClient } from './forecast-client.js';

let forecastClient=null;
// Cached charts may stay visible while the next history revision is in flight.
// No spending advice or forecast may combine it with a newer balance.
const historyPending = app => !app.historyLoaded || (app.historyWanted && app.historyWanted!==app.historyRevision);
const forecastKey = app => JSON.stringify([app.accounts.map(a=>[historyBinding(a),a.historyIdentity,a.plan,a.signedIn,a.error,a.updatedAt,a.usage]),app.historyRevision,app.historyAt,app.historyAccount,app.paceMultiplier,app.includeResets]);
const unavailableForecast = (message,status='unavailable') => ({status,message,rate:null,days:null,points:[],steps:[],early:false});
// Reuse the balance predicate on both sides of the cache. This covers both
// the inclusive age limit and readings that were initially in the future.
const freshnessChanged = (app,at) => app.accounts.some(a=>isFresh(a,at)!==isFresh(a,app.now));
const validForecastCache = app => app.analysisResult && app.analysisKey===forecastKey(app) &&
  app.now>=app.analysisResult.now && app.now<app.analysisExpires && !freshnessChanged(app,app.analysisResult.now);
function shownForecast(app,kind) {
  if(app.connectionError||app.historyError||app.stopped)return unavailableForecast('Reconnect and refresh history for a current forecast.');
  if(historyPending(app))return unavailableForecast('Reading usage history…','learning');
  if(app.analysisError)return unavailableForecast(app.analysisError);
  if(!validForecastCache(app))
    return unavailableForecast('Calculating the account strategy…','learning');
  const result=app.analysisResult[kind],elapsed=Math.max(0,(app.now-app.analysisResult.now)/86400000),shift=n=>Number.isFinite(n)?Math.max(0,n-elapsed):n;
  // Reaching the horizon gives a lower bound, not a date of exhaustion.
  const remaining=n=>n>=30?n:shift(n);
  const steps=result.steps?.map(s=>({...s,day:shift(s.day),until:shift(s.until),resetExpiresAt:shift(s.resetExpiresAt),
    redemptionDeadline:shift(s.redemptionDeadline),displaced:shift(s.displaced),nextRefill:shift(s.nextRefill)}));
  // An immediate reset can enter its final minute between worker runs.
  const urgent=steps?.some(s=>s.action==='redeem' && s.day===0 && Math.round(s.redemptionDeadline*86400000)<60000);
  // Advance the speed label on the countdown tick, even between worker runs.
  const speed=result.speed;
  return {...result,days:result.days==null?null:remaining(result.days),fasterDays:remaining(result.fasterDays),recovery:shift(result.recovery),
    speed:speed?.validThrough < app.now ? speed.after : speed,
    steps,message:urgent && result.timingWarning ? result.timingWarning : result.message,
    points:result.points.map(p=>({...p,day:shift(p.day)}))};
}

const initial = location.hash.slice(1);
if (initial) { sessionStorage.setItem('session', initial); history.replaceState(null, '', '/'); }
const token = sessionStorage.getItem('session');

createApp({
  data: () => ({ accounts: [], login: null, error: '', connectionError: '', loaded: false, loading: true, maximized: false, trayAvailable: false, now: Date.now(), stopped: false,
    refreshing: false, adding: false, copyStatus: '', poll: null, clock: null,
    activeView: 'overview', accountQuery: '', accountMenu: null, accountMenuUp: false,
    themes, theme: resolveTheme(document.documentElement.dataset.theme).id, themeOpen: false,
    themeSaving: false, themeError: '', themePosition: {left:0,top:0},
    about: null, aboutLoading: false, aboutError: '', aboutLinkError: '', aboutLinkUrl: '',
    histories: [], historyLoaded: false, historyBusy: false, historyError: '', historyRevision: '', historyWanted: '', accountRequest: 0, historyAt: Date.now(),
    analysisResult:null,analysisKey:'',analysisPendingKey:'',analysisFailedKey:'',analysisStartedAt:0,analysisExpires:0,analysisBusy:false,analysisError:'',analysisGeneration:0,
    historyAccount: 'all', historyDays: 30, historyMetric: 'remaining', paceMultiplier: 1, includeResets: true }),
  computed: { overview() { return summarizeUsage(this.accounts, this.now); },
    recommendation() {
      if (this.stopped || this.connectionError) return {status:'unavailable', next:null, order:[], excluded:[], warnings:[]};
      if(!this.historyError && (historyPending(this) || this.analysisBusy))return {status:'loading',next:null,order:[],excluded:[],warnings:[]};
      const forecast = !this.historyError && this.historyLoaded ? this.overviewForecast : null;
      return recommendUsage(this.accounts, this.now, forecast?.first ? forecast.rate : null, forecast);
    },
    currentTheme() { return resolveTheme(this.theme); },
    iconUrl() { return '/headroom-' + this.theme + '.svg'; },
    visibleAccounts() { const query=this.accountQuery.trim().toLowerCase(); return this.accounts.filter(a=>[a.email,a.workspace,this.planName(a.plan)].some(value=>value?.toLowerCase().includes(query))); },
    monitorLabel() { return this.stopped ? 'Monitoring stopped' : this.connectionError ? 'Disconnected' : !this.loaded ? 'Connecting…' : !this.accounts.length ? 'Ready to connect' : this.overview.fresh<this.overview.accounts ? 'Accounts need attention' : 'Monitoring'; },
    overviewForecast() { return shownForecast(this,'overview'); },
    speedAdvice() {
      const next = this.recommendation.next;
      return next?.action === 'use' && next.id === this.overviewForecast.first?.id
        ? this.overviewForecast.speed : null;
    },
    overviewForecastLoading() { return !this.historyError && !this.connectionError && (historyPending(this) || this.analysisBusy || this.accounts.some(isAccountLoading)); },
    overviewForecastReady() { return ['covered','shortage'].includes(this.overviewForecast.status); },
    accountColors() { return Object.fromEntries(this.accounts.map((account,index)=>[account.id,historyColor(index,this.currentTheme.chart)])); },
    totalsLoading() { return !this.loaded || this.overview.pending > 0; },
    historyAccounts() { return this.historyAccount === 'all' ? this.accounts : this.accounts.filter(a => a.id === this.historyAccount); },
    forecastLoading() { return !this.historyError && !this.connectionError && (historyPending(this) || this.analysisBusy || this.historyAccounts.some(isAccountLoading)); },
    tokenHistoryLoading() { return this.historyAccounts.some(a => (a.busy || this.historyBusy) && !this.histories.find(h=>h.accountId===a.id)?.tokens?.updatedAt); },
    forecast() { return shownForecast(this,'detail'); },
    forecastReady() { return ['covered','shortage'].includes(this.forecast.status); },
    tokenPlot() { return plotHistory(historySeries(this.historyAccounts,this.histories,this.historyAt,Number(this.historyDays),'tokens',this.accounts,this.currentTheme.chart),this.historyAt,Number(this.historyDays),'tokens'); },
    balancePlot() { return plotHistory(historySeries(this.historyAccounts,this.histories,this.historyAt,Number(this.historyDays),this.historyMetric,this.accounts,this.currentTheme.chart),this.historyAt,Number(this.historyDays),this.historyMetric); },
    historyWarnings() { return [...new Set(this.histories.filter(h => this.historyAccounts.some(a => a.id === h.accountId)).map(h => h.error).filter(Boolean))]; },
    projection() {
      const points=this.forecast.points, max=Math.max(1,...points.map(p=>p.value));
      return {max,d:points.map((p,i)=>`${i?'L':'M'}${(10+p.day/30*880).toFixed(2)},${(100-p.value/max*88).toFixed(2)}`).join(' ')};
    } },
  watch: {
    accounts:'requestForecasts',histories:'requestForecasts',historyAccount:'requestForecasts',paceMultiplier:'requestForecasts',includeResets:'requestForecasts',
    connectionError:'requestForecasts',historyError:'requestForecasts',historyLoaded:'requestForecasts',
    now(){
      if(!this.analysisError && (this.now<this.analysisStartedAt || !this.analysisBusy &&
        (this.now>=this.analysisExpires || freshnessChanged(this,this.analysisStartedAt))))this.requestForecasts();
    }
  },
  methods: {
    async requestForecasts() {
      if(!forecastClient)return;
      if(this.stopped || this.connectionError || this.historyError || historyPending(this) || this.accounts.some(isAccountLoading)) {
        this.analysisGeneration++;forecastClient.cancel();this.analysisResult=null;this.analysisKey='';this.analysisExpires=0;this.analysisStartedAt=0;this.analysisBusy=false;this.analysisPendingKey='';return;
      }
      const key=forecastKey(this);
      if(key===this.analysisFailedKey && this.analysisError)return;
      if(key===this.analysisPendingKey && this.now>=this.analysisStartedAt || validForecastCache(this) && !this.analysisError)return;
      const generation=++this.analysisGeneration;
      this.analysisBusy=true;this.analysisError='';this.analysisFailedKey='';this.analysisPendingKey=key;this.analysisStartedAt=this.now;
      const payload=JSON.parse(JSON.stringify({accounts:this.accounts,histories:this.histories,now:this.now,activity:{account:this.historyAccount,multiplier:Number(this.paceMultiplier),resets:this.includeResets}}));
      try {
        const result=await forecastClient.run(payload);
        if(generation!==this.analysisGeneration || historyPending(this) || key!==forecastKey(this) || this.now<payload.now)return;
        const deadlines=this.accounts.flatMap(a=>[...(a.usage?.quotas||[]).map(q=>q.resetsAt*1000),...(a.usage?.resets||[]).map(r=>r.expiresAt*1000)]).filter(t=>Number.isFinite(t)&&t>payload.now);
        const firstEvents=[result.overview,result.detail].flatMap(f=>[f.steps?.[0]?.until,f.recovery]).filter(t=>Number.isFinite(t)&&t>0).map(t=>payload.now+t*86400000);
        this.analysisExpires=Math.min(payload.now+60000,...deadlines,...firstEvents);
        this.analysisResult=result;this.analysisKey=key;
      }
      catch(e){if(generation===this.analysisGeneration && e.name!=='AbortError'){this.analysisResult=null;this.analysisError=e.message;this.analysisFailedKey=key;}}
      finally {if(generation===this.analysisGeneration){this.analysisBusy=false;this.analysisPendingKey='';}}
    },
    prioritySummary(item) {
      if (item.action === 'redeem') return 'Redeem one full reset in Codex, then refresh Headroom.';
      if (item.summary) return item.summary;
      if (item.kind === 'expiry') return item.expiringCount > 1 ? `Use this balance to make room for ${item.expiringCount} expiring full resets.` : 'Use this balance first, then redeem the expiring full reset.';
      return item.kind === 'refill' ? 'Its remaining allowance refills next.' : 'This account has allowance ready to use.';
    },
    async api(path, method = 'GET', body) {
      const response = await fetch('/api' + path, { method, headers: { 'X-Session': token || '', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body) });
      if (!response.ok) { const value = await response.json().catch(() => ({})); throw new Error(value.text || (response.status === 401 ? 'Launch the utility again to reconnect.' : 'Request failed.')); }
      return response.status === 204 ? null : response.json();
    },
    async load() {
      if (this.stopped) return;
      const request=this.accountRequest=(this.accountRequest||0)+1;
      try {
        const state=await this.api('/accounts');
        if(request!==this.accountRequest || this.stopped)return;
        const previous=new Map(this.accounts.map(a=>[a.id,historyBinding(a)]));
        const changed=state.accounts.some(a=>previous.get(a.id)!==historyBinding(a));
        this.histories=(this.histories||[]).filter(h=>state.accounts.some(a=>a.id===h.accountId && previous.get(a.id)===historyBinding(a) && (!a.historyIdentity||a.historyIdentity===h.identity)));
        if(changed)this.historyRevision='';
        this.accounts=state.accounts;this.now=Date.now();this.login=state.login;this.loaded=true;this.connectionError='';
        if (!this.accounts.length) { this.activeView='overview'; this.accountQuery=''; }
        if (this.accountMenu && !this.accounts.some(a=>a.id===this.accountMenu)) this.accountMenu=null;
        if (this.historyAccount !== 'all' && !this.accounts.some(a=>a.id===this.historyAccount)) this.historyAccount='all';
        const revision=JSON.stringify(this.accounts.map(a=>[historyBinding(a),a.historyIdentity,a.updatedAt,a.busy,a.plan,a.usage]));
        if(revision!==this.historyWanted)this.historyError='';
        this.historyWanted=revision;
        if(revision!==this.historyRevision || !this.historyLoaded)this.loadHistory();
      }
      catch(e) {if(request===this.accountRequest)this.connectionError='Unable to reach the monitor. '+e.message;}
      finally {if(request===this.accountRequest)this.loading=false;}
    },
    async loadHistory() {
      if(this.historyBusy || !this.loaded || this.stopped)return;
      this.historyBusy=true;
      const revision=this.historyWanted, bindings=new Map(this.accounts.map(a=>[a.id,historyBinding(a)]));
      try {
        const result=await this.api('/history');
        if(this.stopped || revision!==this.historyWanted || this.accounts.some(a=>bindings.get(a.id)!==historyBinding(a)))return;
        this.histories=result.accounts.filter(h=>this.accounts.some(a=>a.id===h.accountId && (!a.historyIdentity || a.historyIdentity===h.identity)));
        // A history response can include observations newer than the last account
        // poll. Evaluate it at receipt time, while retaining clock-rollback guards.
        this.now=Date.now();this.historyAt=this.now;
        this.historyRevision=revision;this.historyLoaded=true;this.historyError='';
      }
      catch {if(revision===this.historyWanted)this.historyError='History could not be loaded. Current account readings are still available.';}
      finally {
        this.historyBusy=false;
        if(!this.stopped && revision!==this.historyWanted)this.loadHistory();
      }
    },
    switchView(view) { this.activeView=view; this.accountMenu=null; this.closeThemeMenu(); this.$nextTick(()=>{ const content=document.querySelector('.content'); if(content) content.scrollTop=0; }); },
    showHistory(account = null) { this.historyAccount=account?.id || 'all'; this.paceMultiplier=1; this.includeResets=true; this.switchView('activity'); },
    accountTone(account) { return this.isLoading(account)||account.busy ? 'loading' : this.needsSignIn(account) ? 'offline' : this.isStale(account)||account.error ? 'stale' : account.usage?.ordinaryUsageAllowed===false ? 'depleted' : account.usage?.ordinaryUsageAllowed==null ? 'stale' : 'healthy'; },
    toggleAccountMenu(account, event) {
      this.closeThemeMenu();
      this.accountMenu=this.accountMenu===account.id?null:account.id;
      const button=event?.currentTarget, content=document.querySelector('.content');
      this.accountMenuUp=!!(button && content && content.getBoundingClientRect().bottom-button.getBoundingClientRect().bottom<180);
    },
    closeAccountMenu(restoreFocus = false) { const id=this.accountMenu; this.accountMenu=null; if(restoreFocus && id) this.$nextTick(()=>document.getElementById('account-menu-'+id)?.focus()); },
    headerDown(event) { if(!event.target.closest('button,input,select,a,summary,[data-no-drag]'))this.titleDown(event); },
    positionThemeMenu() {
      const rect=document.getElementById('theme-picker')?.getBoundingClientRect();
      if(rect)this.themePosition={left:Math.max(12,Math.min(rect.right-316,window.innerWidth-328)),top:rect.bottom+10};
    },
    toggleThemeMenu() {
      if(this.themeOpen){this.closeThemeMenu();return;}
      this.closeAccountMenu();this.themeError='';this.positionThemeMenu();this.themeOpen=true;
      this.$nextTick(()=>document.querySelector('.theme-option[aria-pressed="true"]')?.focus());
    },
    closeThemeMenu(restoreFocus = false) { this.themeOpen=false;if(restoreFocus)this.$nextTick(()=>document.getElementById('theme-picker')?.focus()); },
    applyTheme(id) {
      this.theme=resolveTheme(id).id;document.documentElement.dataset.theme=this.theme;
      const favicon=document.querySelector('link[rel="icon"]');if(favicon)favicon.href='/headroom-'+this.theme+'.svg';
    },
    async selectTheme(id) {
      if(this.themeSaving || id===this.theme)return;
      const previous=this.theme;
      this.applyTheme(id);this.themeSaving=true;this.themeError='';
      try { const saved=await this.api('/appearance','POST',{theme:this.theme});this.applyTheme(saved.theme); }
      catch { this.applyTheme(previous);this.themeError='Could not save the theme. Please try again.'; }
      finally { this.themeSaving=false; }
    },
    showAbout() {
      this.closeThemeMenu(); this.closeAccountMenu(); this.aboutLinkError='';
      if(!this.$refs.aboutDialog.open)this.$refs.aboutDialog.showModal();
      if(!this.about)this.loadAbout();
    },
    async loadAbout() {
      if(this.aboutLoading)return;
      this.aboutLoading=true;this.aboutError='';
      try { this.about=await this.api('/about'); }
      catch { this.aboutError='App details could not be loaded. Please try again.'; }
      finally { this.aboutLoading=false; }
    },
    closeAbout() { this.$refs.aboutDialog.close(); },
    aboutKeydown(event) {
      if(event.key!=='Tab')return;
      const items=[...this.$refs.aboutDialog.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),summary,[tabindex="0"]')].filter(el=>el.getClientRects().length);
      const first=items[0],last=items.at(-1);
      if(first && (event.shiftKey ? document.activeElement===first : document.activeElement===last)){
        event.preventDefault();(event.shiftKey?last:first).focus();
      }
    },
    async openAboutLink(destination) {
      this.aboutLinkError='';
      try { await this.api('/about/open/'+destination,'POST'); }
      catch {
        this.aboutLinkError='Could not open your browser. Copy this address and open it manually.';
        this.aboutLinkUrl=({source:this.about.repositoryUrl,license:this.about.licenseUrl,notices:this.about.noticesUrl})[destination];
      }
    },
    async action(fn) { this.error = ''; try { await fn(); await this.load(); } catch (e) { this.error = e.message; } },
    async add() { this.adding = true; await this.action(async () => { this.login = await this.api('/accounts/login', 'POST', { deviceCode: false }); this.copyStatus = ''; await this.api('/login/open', 'POST'); }); this.adding = false; },
    async remove(account) { this.closeAccountMenu(); if (confirm(`Remove ${account.name}? This signs out its dashboard connection.`)) await this.action(() => this.api('/accounts/' + account.id, 'DELETE')); },
    async signIn(account, deviceCode) { await this.action(async () => { this.login = await this.api(`/accounts/${account.id}/login`, 'POST', { deviceCode }); this.copyStatus = ''; await this.api('/login/open', 'POST'); }); },
    async cancelLogin() { await this.action(() => this.api('/login/cancel', 'POST')); },
    async openLogin() { await this.action(() => this.api('/login/open', 'POST')); },
    async copyLink() { try { await navigator.clipboard.writeText(this.login.url); this.copyStatus = 'Link copied. Paste it into the browser profile you want.'; } catch { this.copyStatus = 'Select the sign-in link above and press Ctrl+C to copy it.'; } },
    async refreshAll() { this.analysisFailedKey='';this.analysisError='';this.analysisExpires=0;this.requestForecasts();if (!this.loaded) { this.loading = true; await this.load(); return; } this.refreshing = true; await this.action(() => this.api('/refresh', 'POST')); this.refreshing = false; },
    windowAction(action, details = {}) { window.external?.sendMessage?.(JSON.stringify({ action, ...details })); },
    titleDown(event) { if (event.button !== 0) return; event.preventDefault(); this.windowAction(event.detail === 2 ? 'maximize' : 'drag', { x: Math.round(event.screenX), y: Math.round(event.screenY) }); },
    resizeDown(event, edge) { if (event.button === 0) this.windowAction('resize', { edge, x: Math.round(event.screenX), y: Math.round(event.screenY) }); },
    isStale(a) { return a.usage && !isFresh(a,this.now); },
    resetInventory(a) { return isFresh(a,this.now) ? fullResets(a.usage,this.now/1000) : {count:null,resets:[],unknown:1,expired:0}; },
    isLoading: isAccountLoading,
    needsSignIn(a) { return !this.isLoading(a) && ((!a.signedIn && !!a.updatedAt) || /\b401\b|\bunauthorized\b|\bnot (?:logged|signed) in\b|\b(?:token|session|credentials?)\b.{0,30}\b(?:expired|invalid|revoked)\b|\b(?:expired|invalid|revoked)\b.{0,30}\b(?:token|session|credentials?)\b|\brefresh_token_(?:expired|reused|invalidated)\b|\bre-?authenticate\b/i.test(a.error || '')); },
    accountStatus(a) { return this.isLoading(a) ? 'Checking…' : a.busy ? 'Refreshing…' : this.needsSignIn(a) ? 'Sign in needed' : this.isStale(a) ? 'Stale' : a.error ? 'Unavailable' : a.usage?.ordinaryUsageAllowed === false ? 'Limit reached' : a.usage?.ordinaryUsageAllowed == null ? 'Usage unconfirmed' : 'Connected'; },
    duplicate(a) { return a.signedIn && this.accounts.some(b=>b.id!==a.id && b.signedIn && accountIdentity(a,this.accounts)===accountIdentity(b,this.accounts)); },
    planName(plan) { return ({free:'Free', go:'Go', plus:'Plus', pro:'Pro 200', prolite:'Pro 100', promax:'Pro 500', team:'Team', business:'Business', enterprise:'Enterprise', ent26:'Enterprise', edu:'Edu', unknown:'Unknown plan'})[plan] || (plan || 'Unknown plan').replaceAll('_', ' '); },
    amount(value) {
      if(value==null)return 'Unavailable';
      const precision=value>0 && value<.01 ? {maximumSignificantDigits:2} : {maximumFractionDigits:2};
      return new Intl.NumberFormat(undefined,precision).format(value);
    },
    compact(value) { return new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1}).format(value); },
    dayLabel(seconds, utc = true) { return new Date(seconds*1000).toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:utc?'UTC':undefined}); },
    runway(days) { return days == null ? 'Learning…' : days >= 30 ? '30+ days' : days < 1 ? (days <= 0 ? 'Now' : '≈ ' + this.amount(days*24) + ' hours') : '≈ ' + this.amount(days) + ' days'; },
    historyPointTitle(line,point,metric) { return line.label + ' · ' + (metric==='tokens' ? this.dayLabel(point.at) : this.shortDate(point.at)) + ' · ' + this.amount(point.value) + (metric==='tokens'?' tokens':metric==='remaining'?'% remaining':' resets'); },
    shortDate(seconds) { return seconds == null ? 'Date unavailable' : new Date(seconds * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); },
    limitMessage(quota) { return ({rate_limit_reached: 'Allowance used up', workspace_owner_credits_depleted: 'Workspace credits exhausted', workspace_member_credits_depleted: 'Member credits exhausted', workspace_owner_usage_limit_reached: 'Workspace usage limit reached', workspace_member_usage_limit_reached: 'Member usage limit reached'})[quota.limitReached] || 'Usage is currently limited'; },
    date(seconds) { return seconds == null ? 'Reset time unknown' : new Date(seconds * 1000).toLocaleString(); },
    countdown(seconds) {
      if (seconds == null) return 'Unknown';
      let left = Math.ceil(seconds - this.now / 1000);
      if (left <= 0) return 'Due · awaiting refresh';
      const days = Math.floor(left / 86400); left %= 86400;
      const hours = Math.floor(left / 3600); left %= 3600;
      return (days ? `${days}d ` : '') + [hours, Math.floor(left / 60), left % 60].map(n => String(n).padStart(2, '0')).join(':');
    },
    resetTiming(seconds) {
      const total=Math.floor(seconds-this.now/1000);
      if(total<=0)return 'under a second';
      const hours=Math.floor(total/3600), minutes=Math.floor(total/60)%60;
      return (hours ? hours+'h ' : '')+(minutes || hours ? minutes+'m ' : '')+(total%60)+'s';
    },
    timeLeft(seconds) {
      if(seconds==null) return 'Time unknown';
      const ms=seconds*1000-this.now;
      if(ms<=0) return 'Awaiting refresh';
      if(ms<1000) return '<1s';
      const total=Math.floor(ms/1000), minutes=Math.floor(total/60);
      const days=Math.floor(minutes/1440), hours=Math.floor(minutes%1440/60), rest=minutes%60;
      return [days && days+'d',hours && hours+'h',rest && rest+'m',
        !days && total%60 && total%60+'s'].filter(Boolean).join(' ');
    }
  },
  beforeUnmount(){forecastClient?.cancel();clearInterval(this.poll);clearInterval(this.clock);},
  mounted() {
    forecastClient=new ForecastClient();
    document.getElementById('boot-status')?.remove();
    window.external?.receiveMessage?.(message => {
      if (message === 'window:maximized') this.maximized = true;
      else if (message === 'window:restored') this.maximized = false;
      else if (message === 'window:tray') this.trayAvailable = true;
      else if (message === 'window:no-tray') this.trayAvailable = false;
      else if (message === 'window:about') this.showAbout();
    });
    this.windowAction('ready');
    this.load().then(async () => {
      await this.$nextTick();
      await afterFirstPaint();
      this.windowAction('painted');
    });
    this.poll = setInterval(() => this.load(), 3000);
    this.clock = setInterval(() => this.now = Date.now(), 1000);
    document.addEventListener('click', () => { this.closeAccountMenu(); this.closeThemeMenu(); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if (this.themeOpen) this.closeThemeMenu(true);
        else this.closeAccountMenu(true);
      }
    });
    window.addEventListener('resize', () => { if (this.themeOpen) this.positionThemeMenu(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { this.load(); this.loadHistory(); }
    });
  }
}).mount('#app');
