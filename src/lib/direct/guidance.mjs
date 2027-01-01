// Guidance only. All retries still go through the normal preview and validation.
export function fileRecovery(message){
    if(/パスワード.*異なる|ファイルが破損/.test(message))
        return {retry:true,text:'同期パスワードを入力し直してください。再試行しても開けない場合は、相手から同じファイルをもう一度受け取ってください。'};
    if(/今回の依頼に対する返信/.test(message))
        return {text:'最新の依頼に対する返信を選んでください。新しい依頼を作ると、それ以前の返信は使えません。'};
    if(/反映済み/.test(message))
        return {text:'同じファイルを再度反映する必要はありません。「最終同期」で履歴を確認してください。'};
    if(/この端末で作った|別の端末宛て|種類が違います/.test(message))
        return {text:'依頼（request）は相手の端末で、返信（reply）は依頼元の端末で開きます。'};
    if(/形式|ヘッダー|途中で切れ|暗号化されたRadExam/.test(message))
        return {text:'相手から届いた同期用の .radexamsync または .txt を選んでください。バックアップはデータ管理から読み込みます。'};
    return null;
}

export function syncStep({file,mobile,review,complete,waiting,output,incoming,code,ready,automatic,sent}){
    if(review) return ['内容を確認','競合がある場合は採用する内容を選んでから反映します。'];
    if(complete) return ['同期完了','最終同期から送受信の内訳を確認できます。'];
    if(file){
        if(waiting) return ['ファイルを待機中','見つからない場合は待機を停止し、届いたファイルを手動で選択します。'];
        if(incoming) return ['受信したファイルを確認','相手と決めた同期パスワードを入力し、受信内容を確認します。'];
        if(output) return output.name.startsWith('RadExam-reply-')
            ? ['返信を渡す','依頼元の端末で返信を読み込み、反映すると完了です。']
            : ['依頼を渡す','相手が反映して作った返信を、この端末で読み込みます。'];
        return ['ファイルで往復','AirDrop・Quick Shareなどで依頼と返信を渡します。両端末で同じ同期パスワードを使います。'];
    }
    if(ready){
        if(sent) return ['相手の反映待ち','両端末に完了が表示されるまで、この画面を開いておきます。'];
        if(automatic) return ['自動同期中','両端末の画面を開いたままお待ちください。'];
        return mobile?['接続済み','PC側で相手を確認し、送信してください。']:['接続済み','接続先の端末名を確認して送信してください。'];
    }
    if(code) return mobile?['接続待ち','別タブにエラーが出た場合は、この画面に戻って新しいQRを読み取ります。']
        :['読み取り待ち','スマホ・タブレットの「端末間同期」で、表示中のQRを読み取ります。'];
    return ['QRで接続',mobile?'PCと同じWi-Fiに接続し、PCに表示したQRを読み取ります。':'両端末を同じWi-Fiに接続し、スマホ・タブレットで「端末間同期」を開きます。'];
}
