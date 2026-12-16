export async function mountProviderSettings(root,{api,onSaved}){
  if(!root)return;
  root.textContent='Loading AI settings…';
  let settings;
  try{settings=await api('/api/ai-provider');}
  catch(error){if(root.isConnected)root.textContent=error.message;return;}
  if(!root.isConnected)return;
  if(settings.available===false){root.textContent=settings.message;return;}
  root.innerHTML=`<form id="ai-provider-form">
    <label class="field">Provider<select name="preset"><option value="custom">Custom / compatible API</option><option value="openai">OpenAI</option><option value="openrouter">OpenRouter</option><option value="ollama">Ollama</option></select></label>
    <label class="field">API base URL<input name="baseUrl" type="url" maxlength="1000" required placeholder="https://api.openai.com/v1"></label>
    <label class="field">API format<select name="protocol"><option value="responses">Responses API</option><option value="chat">Chat Completions (OpenAI-compatible)</option></select></label>
    <label class="field">Model<input name="model" maxlength="200" required placeholder="Enter the provider’s model ID"></label>
    <label class="field">API key<input name="apiKey" type="password" autocomplete="new-password" maxlength="8192"></label>
    <p id="ai-key-state" class="muted"></p>
    <label class="complete-toggle"><input type="checkbox" name="clearKey">Remove saved key</label>
    <label class="complete-toggle"><input type="checkbox" name="noKey">No API key required</label>
    <label class="complete-toggle"><input type="checkbox" name="enabled">Enable AI</label>
    <p class="muted">${settings.source==='shared'?'Shared by the roadmap and tutor. Save once here or in Tutor Settings; your key persists across sign-out and server restarts.':'These settings control the roadmap assistant. Connect the tutor to share AI settings between both apps.'}</p>
    <div class="arrow-actions"><button type="button" class="secondary" id="test-ai-provider">Test connection</button><button type="submit" class="primary">Save AI settings</button></div>
    <p id="ai-provider-message" role="status" aria-live="polite"></p>
  </form>`;
  const form=root.querySelector('form'),fields=form.elements,message=root.querySelector('#ai-provider-message');
  const show=value=>{
    fields.baseUrl.value=value.baseUrl;fields.protocol.value=value.protocol;fields.model.value=value.model;
    fields.apiKey.value='';fields.clearKey.checked=false;fields.noKey.checked=value.noKey;fields.enabled.checked=value.enabled;
    root.querySelector('#ai-key-state').textContent=value.hasKey?'A key is saved on the server. Leave blank to keep it for this endpoint.':'No API key saved.';
  };
  show(settings);
  fields.preset.onchange=()=>{
    const preset={openai:['https://api.openai.com/v1','responses'],openrouter:['https://openrouter.ai/api/v1','chat'],ollama:['http://127.0.0.1:11434/v1','chat']}[fields.preset.value];
    if(preset){fields.baseUrl.value=preset[0];fields.protocol.value=preset[1];fields.apiKey.value='';fields.noKey.checked=fields.preset.value==='ollama';}
  };
  let busy=false;
  async function run(test){
    if(busy||!form.reportValidity())return;
    busy=true;message.textContent=test?'Testing connection…':'Saving settings…';
    const buttons=[...form.querySelectorAll('button')];buttons.forEach(button=>button.disabled=true);
    const body={baseUrl:fields.baseUrl.value.trim(),model:fields.model.value.trim(),protocol:fields.protocol.value,
      apiKey:fields.apiKey.value,clearKey:fields.clearKey.checked,noKey:fields.noKey.checked,enabled:fields.enabled.checked};
    try{
      const value=await api('/api/ai-provider',{method:test?'POST':'PUT',body:JSON.stringify(body)});
      if(!root.isConnected)return;
      if(!test){show(value);await onSaved();}
      message.textContent=test?'Connection successful. Save to apply these settings.':'AI settings saved.';
    }catch(error){if(root.isConnected)message.textContent=error.message;}
    finally{busy=false;buttons.forEach(button=>button.disabled=false);}
  }
  form.onsubmit=event=>{event.preventDefault();run(false);};
  root.querySelector('#test-ai-provider').onclick=()=>run(true);
}
