import { Route, Routes } from 'react-router';
import Home from './paginas/Home';
import Sobre from './paginas/Sobre';

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="sobre" element={<Sobre />} />
    </Routes>
  );
}
