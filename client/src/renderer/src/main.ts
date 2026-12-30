import { createApp } from 'vue'
import { installPythonProviders } from './python/providers'
import { ensureBinanceSpotEndpoints } from './market/types'
import App from './App.vue'
import './styles/app.css'
import 'splitpanes/dist/splitpanes.css'

installPythonProviders()
void ensureBinanceSpotEndpoints()
createApp(App).mount('#app')
