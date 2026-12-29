import Link from 'next/link';
import DirectSync from '@/components/DirectSync';

export default function DirectPage(){
    return <main style={{maxWidth:'54rem',margin:'auto',padding:'1rem'}}>
        <Link href="/">← ホーム</Link>
        <h1>端末間同期</h1>
        <DirectSync/>
    </main>;
}
