import { createRoot } from 'react-dom/client'
import '../../../src/styles.css'
import '../../../src/components/genealogy/genealogy.css'
import GenealogyApp from '../../../src/components/genealogy/GenealogyApp'

createRoot(document.getElementById('root')!).render(<div className="gn-page"><main className="gn-main"><GenealogyApp/></main></div>)
