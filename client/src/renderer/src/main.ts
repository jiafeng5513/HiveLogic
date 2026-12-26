import { createApp } from 'vue'
import { installPythonProviders } from './python/providers'
import App from './App.vue'
import './styles/app.css'
import 'splitpanes/dist/splitpanes.css'

installPythonProviders()
createApp(App).mount('#app')
