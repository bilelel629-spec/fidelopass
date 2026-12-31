import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Keyboard, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useNetInfo } from '@react-native-community/netinfo';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import * as Sharing from 'expo-sharing';
import * as Location from 'expo-location';
import { File, Paths } from 'expo-file-system';
import config from './app.json';
import { Scanner } from './src/Scanner';
import { Header, MoreMenu, TabBar } from './src/Chrome';
import { MAX_EXPORT_BYTES, WEB_BRIDGE, decodeBase64, locationResultScript, parseExport, parseLocationRequest, scanScript, type LocationRequest } from './src/bridge';
import { SITE_ORIGIN, START_URL, isAppPage, isExternalUrl, isInvoiceUrl, isMerchantUrl, isOAuthUrl, isSiteUrl } from './src/navigation';

export default function App() {
  return <SafeAreaProvider><MerchantApp /></SafeAreaProvider>;
}

function MerchantApp() {
  const web = useRef<WebView<object>>(null);
  const currentUrl = useRef(START_URL);
  const pendingScan = useRef<{ id: number; code: string } | null>(null);
  const nextScanId = useRef(0);
  const exportBusy = useRef(false);
  const locationBusy = useRef(false);
  const [sourceUrl, setSourceUrl] = useState(START_URL);
  const [url, setUrl] = useState(START_URL);
  const [canGoBack, setCanGoBack] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState(false);
  const [scanner, setScanner] = useState(false);
  const [activePoint, setActivePoint] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const network = useNetInfo();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const merchant = isMerchantUrl(url);

  function navigate(path: string) {
    setMore(false);
    if (offline) return;
    const target = new URL(path, SITE_ORIGIN).href;
    if (!isAppPage(target)) return;
    setFailure(false);
    if (isSiteUrl(currentUrl.current)) {
      web.current?.injectJavaScript(`window.location.assign(${JSON.stringify(target)}); true;`);
    } else setSourceUrl(target);
  }

  function openScanner() {
    if (offline) {
      Alert.alert('Connexion requise', 'Reconnectez-vous avant de rechercher une carte.');
      return;
    }
    setScanner(true);
  }

  function openPointSelector() {
    setMore(false);
    if (isMerchantUrl(currentUrl.current)) {
      web.current?.injectJavaScript("document.getElementById('mobile-more-btn')?.click(); true;");
    }
  }

  function deliverScan() {
    const scan = pendingScan.current;
    if (scan && isMerchantUrl(currentUrl.current) && new URL(currentUrl.current).pathname === '/dashboard/scan') {
      web.current?.injectJavaScript(scanScript(scan.code, scan.id));
    }
  }

  function back() {
    if (more) { setMore(false); return true; }
    if (canGoBack) { web.current?.goBack(); return true; }
    return false;
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', back);
    return () => subscription.remove();
  }, [canGoBack, more]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    const active = AppState.addEventListener('change', (state) => {
      if (state === 'active' && isSiteUrl(currentUrl.current)) {
        // Reuse the site's existing session refresh guard after returning to the app.
        web.current?.injectJavaScript("window.dispatchEvent(new Event('focus')); true;");
      }
    });
    return () => { show.remove(); hide.remove(); active.remove(); };
  }, []);

  async function external(value: string) {
    if (!isExternalUrl(value)) return;
    try { await Linking.openURL(value); }
    catch { Alert.alert('Lien indisponible', 'Impossible d’ouvrir ce lien sur le téléphone.'); }
  }

  async function onMessage(event: WebViewMessageEvent) {
    if (!isSiteUrl(event.nativeEvent.url) || event.nativeEvent.data.length > Math.ceil(MAX_EXPORT_BYTES / 3) * 4 + 1024) return;
    let message: unknown;
    try { message = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if ('type' in message && event.nativeEvent.url.split('#')[0] === currentUrl.current && isMerchantUrl(currentUrl.current)) {
      if (message.type === 'active-point' && 'name' in message) {
        setActivePoint(typeof message.name === 'string' ? message.name.trim().slice(0, 120) || null : null);
        return;
      }
      if (message.type === 'scan-delivery' && 'id' in message && pendingScan.current?.id === message.id) {
        pendingScan.current = null;
        if (!('accepted' in message && message.accepted === true)) {
          Alert.alert('Recherche indisponible', 'Le scanner n’a pas pu transmettre la carte.', [
            { text: 'Fermer', style: 'cancel' },
            { text: 'Scanner à nouveau', onPress: openScanner },
          ]);
        }
        return;
      }
    }
    const location = parseLocationRequest(message);
    if (location) { void locate(location, event.nativeEvent.url); return; }
    if ('type' in message && message.type === 'error') {
      const text = 'message' in message && typeof message.message === 'string' ? message.message.slice(0, 200) : 'Impossible de préparer le fichier.';
      Alert.alert('Export', text);
      return;
    }
    const file = parseExport(message);
    if (!file || exportBusy.current) return;
    exportBusy.current = true;
    let target: File | undefined;
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('Le partage de fichiers est indisponible sur ce téléphone.');
      target = new File(Paths.cache, `${Date.now()}-${file.name}`);
      target.create();
      target.write(decodeBase64(file.base64));
      await Sharing.shareAsync(target.uri, { mimeType: file.mime, dialogTitle: 'Exporter depuis Fidelopass' });
    } catch (error) {
      Alert.alert('Export', error instanceof Error ? error.message : 'Impossible de partager ce fichier.');
    } finally {
      try { if (target?.exists) target.delete(); } catch { /* OS also clears this temporary cache. */ }
      exportBusy.current = false;
    }
  }

  async function locate(request: LocationRequest, requestUrl: string) {
    const reply = (result: object) => {
      if (currentUrl.current === requestUrl.split('#')[0]) {
        web.current?.injectJavaScript(locationResultScript(requestUrl, request.id, result));
      }
    };
    if (locationBusy.current) { reply({ error: { code: 2, message: 'Une recherche de position est déjà en cours.' } }); return; }
    locationBusy.current = true;
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) { reply({ error: { code: 1, message: 'Localisation refusée. Vous pouvez saisir l’adresse manuellement.' } }); return; }
      // The page starts its timeout after the OS permission dialog has closed.
      reply({ granted: true });
      const cached = request.maximumAge > 0 ? await Location.getLastKnownPositionAsync({ maxAge: request.maximumAge }) : null;
      const position = cached ?? await Location.getCurrentPositionAsync({ accuracy: request.highAccuracy ? Location.Accuracy.High : Location.Accuracy.Balanced });
      reply({ position: { coords: position.coords, timestamp: position.timestamp } });
    } catch { reply({ error: { code: 2, message: 'Position indisponible. Vérifiez la localisation du téléphone ou saisissez l’adresse.' } }); }
    finally { locationBusy.current = false; }
  }

  async function downloadFile(value: string) {
    if (isSiteUrl(value) && isSiteUrl(currentUrl.current)) {
      web.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('fidelopass:download', { detail: ${JSON.stringify(value)} })); true;`);
      return;
    }
    if (!isInvoiceUrl(value) || exportBusy.current) return;
    exportBusy.current = true;
    const target = new File(Paths.cache, `fidelopass-facture-${Date.now()}.pdf`);
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('Partage indisponible sur ce téléphone.');
      await File.downloadFileAsync(value, target);
      if (target.size > MAX_EXPORT_BYTES) throw new Error('Le fichier dépasse la limite de 10 Mo.');
      await Sharing.shareAsync(target.uri, { mimeType: 'application/pdf', dialogTitle: 'Facture Fidelopass' });
    } catch {
      Alert.alert('Facture', 'Impossible de télécharger cette facture. Ouvrez-la à nouveau depuis votre espace de facturation.');
    } finally {
      try { if (target.exists) target.delete(); } catch { /* OS clears this temporary cache. */ }
      exportBusy.current = false;
    }
  }

  function loaded() {
    setLoading(false);
    if (!isSiteUrl(currentUrl.current)) return;
    web.current?.injectJavaScript(WEB_BRIDGE);
    deliverScan();
  }

  return <SafeAreaView style={styles.screen}>
    <StatusBar style="dark" />
    <Header canGoBack={canGoBack} merchant={merchant} activePoint={activePoint} offline={offline}
      onPointSelector={openPointSelector} onBack={() => canGoBack ? back() : navigate('/dashboard')}
      onReload={() => { setFailure(false); web.current?.reload(); }} />
    {offline && <View accessibilityRole="alert" style={styles.offline}><Text style={styles.offlineText}>Pas de connexion. Reconnectez-vous pour enregistrer vos opérations.</Text></View>}
    <View style={styles.content}>
      <WebView<object> ref={web} style={styles.web} source={{ uri: sourceUrl }}
        applicationNameForUserAgent={`FidelopassMerchant/${config.expo.version}`} originWhitelist={['*']}
        javaScriptEnabled domStorageEnabled sharedCookiesEnabled thirdPartyCookiesEnabled
        incognito={false} mixedContentMode="never" allowFileAccess={false}
        allowsInlineMediaPlayback mediaPlaybackRequiresUserAction geolocationEnabled
        mediaCapturePermissionGrantType="prompt" setSupportMultipleWindows={false}
        injectedJavaScriptBeforeContentLoaded={WEB_BRIDGE} injectedJavaScript={WEB_BRIDGE}
        onMessage={(event) => { void onMessage(event); }}
        onNavigationStateChange={(state) => {
          const cleanUrl = state.url.split('#')[0];
          const previousUrl = currentUrl.current;
          currentUrl.current = cleanUrl;
          if (isMerchantUrl(previousUrl) && new URL(previousUrl).pathname === '/dashboard/scan'
            && isSiteUrl(cleanUrl) && new URL(cleanUrl).pathname !== '/dashboard/scan') pendingScan.current = null;
          if (!isMerchantUrl(cleanUrl)) {
            setActivePoint(null);
            pendingScan.current = null;
          }
          setUrl(cleanUrl);
          setCanGoBack(state.canGoBack);
        }}
        onLoadStart={() => setLoading(true)} onLoadEnd={loaded}
        onError={() => { setLoading(false); setFailure(true); }}
        onHttpError={({ nativeEvent }) => { if (nativeEvent.statusCode >= 500 && nativeEvent.url.split('#')[0] === currentUrl.current) setFailure(true); }}
        onContentProcessDidTerminate={() => web.current?.reload()}
        onRenderProcessGone={() => web.current?.reload()}
        onShouldStartLoadWithRequest={(request) => {
          if (request.url === 'about:blank') return true;
          if (isOAuthUrl(request.url)) return false;
          if (isSiteUrl(request.url) && !isAppPage(request.url)) {
            const path = new URL(request.url).pathname;
            if (path === '/') navigate('/login');
            else if (path.startsWith('/abonnement')) {
              setLoading(false);
              Alert.alert('Accès commerçant', 'Connectez-vous avec un compte Fidelopass disposant d’un accès actif.');
            }
            else Alert.alert('Page du site', 'Cette page s’ouvre depuis www.fidelopass.com, dans votre navigateur.');
            return false;
          }
          if (isAppPage(request.url)) {
            if (new URL(request.url).pathname === '/app/scan' && isMerchantUrl(currentUrl.current)) {
              openScanner(); return false;
            }
            return true;
          }
          if (isInvoiceUrl(request.url)) { void downloadFile(request.url); return false; }
          void external(request.url);
          return false;
        }}
        onOpenWindow={({ nativeEvent }) => {
          if (isAppPage(nativeEvent.targetUrl)) navigate(nativeEvent.targetUrl);
          else void external(nativeEvent.targetUrl);
        }}
        onFileDownload={({ nativeEvent }) => { void downloadFile(nativeEvent.downloadUrl); }} />
      {loading && !failure && <View pointerEvents="none" style={styles.loading}><ActivityIndicator color="#0284c7" size="small" /><Text style={styles.loadingText}>Chargement…</Text></View>}
      {failure && <View style={styles.errorScreen}>
        <Text style={styles.errorTitle}>Connexion interrompue</Text>
        <Text style={styles.errorText}>Vérifiez votre connexion avant de recharger la page. Pour un passage en cours, consultez d’abord le solde du client.</Text>
        <Pressable accessibilityRole="button" style={styles.retry} onPress={() => { setFailure(false); web.current?.reload(); }}><Text style={styles.retryText}>Réessayer</Text></Pressable>
      </View>}
    </View>
    {merchant && !keyboard && <TabBar url={url} offline={offline} onNavigate={navigate} onScan={openScanner} onMore={() => setMore(true)} />}
    {scanner && <Scanner activePoint={activePoint} onClose={() => setScanner(false)} onScan={(code) => {
      setScanner(false);
      if (offline) { Alert.alert('Connexion requise', 'Reconnectez-vous avant de rechercher une carte.'); return; }
      pendingScan.current = { id: ++nextScanId.current, code };
      if (isMerchantUrl(currentUrl.current) && new URL(currentUrl.current).pathname === '/dashboard/scan') deliverScan();
      else navigate('/dashboard/scan');
    }} />}
    <MoreMenu visible={more} offline={offline} onClose={() => setMore(false)} onNavigate={navigate} onPointSelector={openPointSelector} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' }, content: { flex: 1 }, web: { flex: 1, backgroundColor: '#f7fbff' },
  offline: { padding: 10, backgroundColor: '#fef3c7' }, offlineText: { fontSize: 12, color: '#92400e', lineHeight: 17 },
  loading: { position: 'absolute', top: 8, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 9, borderWidth: 1, borderColor: '#e0f2fe' },
  loadingText: { fontSize: 12, color: '#475569' },
  errorScreen: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: '#f7fbff', alignItems: 'center', justifyContent: 'center', padding: 32, gap: 18 },
  errorTitle: { fontSize: 22, fontWeight: '700', color: '#0f172a' }, errorText: { fontSize: 15, lineHeight: 23, color: '#64748b', textAlign: 'center' },
  retry: { backgroundColor: '#0284c7', paddingHorizontal: 28, paddingVertical: 15, borderRadius: 16 }, retryText: { color: 'white', fontWeight: '700' },
});
