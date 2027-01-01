import HomeLink from '@/components/HomeLink';
import DirectSync from '@/components/DirectSync';

export default function DirectPage(){
    return <main style={{maxWidth:'54rem',margin:'auto',padding:'1rem'}}>
        <HomeLink />
        <h1>端末間同期</h1>
        <DirectSync/>
    </main>;
}
