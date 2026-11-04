require('dotenv').config();
const express = require('express');
const { VoiceResponse } = require('twilio/lib/twiml/VoiceResponse');

const app = express();
app.use(express.urlencoded({ extended: false }));

// 1. Cuando Twilio recibe la llamada, genera el primer mensaje y pide que hables
app.post('/voice', (req, res) => {
    const response = new VoiceResponse();
    
    const gather = response.gather({
        input: 'speech',
        action: '/check-asesor', // A dónde ir después de hablar
        language: 'es-MX'
    });
    
    gather.say('Dime si eres asesor o cliente.');
    
    res.type('text/xml');
    res.send(response.toString());
});

// 2. Aquí evaluamos lo que dijo el usuario
app.post('/check-asesor', (req, res) => {
    const speechResult = req.body.SpeechResult || '';
    const response = new VoiceResponse();
    
    if (speechResult.toLowerCase().includes('asesor')) {
        response.say('Bienvenido, asesor.');
        // Aquí conectas al destino final
    } else {
        response.say('No te reconocí como asesor.');
    }
    
    response.hangup();
    res.type('text/xml');
    res.send(response.toString());
});

app.listen(process.env.PORT || 3000);
console.log('Servidor corriendo');