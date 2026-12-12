import {createRoot} from 'react-dom/client';
import '@lms-ng/ui-kit/tokens.css';
import '../src/styles.css';
import '../src/gateway/gateway.css';
import {GatewayHud} from '../src/gateway/GatewayHud';

createRoot(document.getElementById('root')!).render(<GatewayHud />);
