package common

import (
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"net/smtp"
	"regexp"
	"slices"
	"strings"
	"time"
)

// A send must use one provider, SMTP endpoint and sender even if an
// administrator updates the options while the connection is in progress.
type emailDeliverySettings struct {
	provider, systemName                  string
	resendKey, resendFrom                 string
	server, account, from, token          string
	port                                  int
	ssl, startTLS, skipVerify, forceLogin bool
}

func currentEmailDelivery() emailDeliverySettings {
	OptionMapRWMutex.RLock()
	defer OptionMapRWMutex.RUnlock()
	from := SMTPFrom
	if from == "" {
		from = SMTPAccount
	}
	return emailDeliverySettings{
		provider: OptionMap["EmailProvider"], systemName: SystemName,
		resendKey: OptionMap["ResendApiKey"], resendFrom: OptionMap["ResendFrom"],
		server: SMTPServer, port: SMTPPort, account: SMTPAccount, from: from, token: SMTPToken,
		ssl: SMTPSSLEnabled, startTLS: SMTPStartTLSEnabled,
		skipVerify: SMTPInsecureSkipVerify, forceLogin: SMTPForceAuthLogin,
	}
}

func (s emailDeliverySettings) smtpAuth(username, password string) smtp.Auth {
	return &smtpAutoAuth{
		username: username, password: password, server: s.server,
		forceLogin:  s.forceLogin,
		preferLogin: isOutlookServer(s.account) || slices.Contains(EmailLoginAuthServerList, s.server),
	}
}

func (s emailDeliverySettings) tlsConfig() *tls.Config {
	return &tls.Config{
		ServerName:         s.server,
		InsecureSkipVerify: s.skipVerify, // #nosec G402 -- admin-controlled SMTP compatibility option.
	}
}

func (s emailDeliverySettings) newSMTPClient(addr string) (*smtp.Client, error) {
	if s.ssl || (s.port == 465 && !s.startTLS) {
		conn, err := tls.Dial("tcp", addr, s.tlsConfig())
		if err != nil {
			return nil, err
		}
		client, err := smtp.NewClient(conn, s.server)
		if err != nil {
			_ = conn.Close()
			return nil, err
		}
		return client, nil
	}

	client, err := smtp.Dial(addr)
	if err != nil {
		return nil, err
	}

	if s.startTLS {
		startTLSSupported, _ := client.Extension("STARTTLS")
		if !startTLSSupported {
			_ = client.Close()
			return nil, fmt.Errorf("SMTP server does not support STARTTLS")
		}
		if err := client.StartTLS(s.tlsConfig()); err != nil {
			_ = client.Close()
			return nil, err
		}
	}

	return client, nil
}

// EmailDeliveryConfigured reports whether SendEmail has the settings the
// selected provider needs. It does not contact the provider.
func EmailDeliveryConfigured() bool {
	s := currentEmailDelivery()
	switch s.provider {
	case "resend":
		return ValidateResendConfiguration(s.resendKey, s.resendFrom) == nil
	case "", "smtp":
		return strings.TrimSpace(s.server) != "" && strings.Contains(s.from, "@")
	}
	return false
}

// EmailLogReference stands for an email address in server logs, which must
// not carry the address itself: a digest of the normalized address. The lines
// about a known address can be found by computing its reference.
func EmailLogReference(email string) string {
	return "email_ref=" + ReferenceDigest([]byte(strings.ToLower(strings.TrimSpace(email))))
}

// EmailDeliveryLogText describes a failed delivery for the server log: the
// recipient's reference and the error, in which the addresses a mail server
// echoes back are replaced by their references.
func EmailDeliveryLogText(receiver string, err error) string {
	return EmailLogReference(receiver) + ": " + redactEmailAddresses(err.Error(), receiver)
}

// redactEmailAddresses replaces each of the ";"-separated receiver addresses
// in text bound for the server log, in any letter case, by its reference.
func redactEmailAddresses(text string, receiver string) string {
	for address := range strings.SplitSeq(receiver, ";") {
		if address = strings.TrimSpace(address); address != "" {
			text = regexp.MustCompile("(?i)"+regexp.QuoteMeta(address)).ReplaceAllLiteralString(text, EmailLogReference(address))
		}
	}
	return text
}

func SendEmail(subject string, receiver string, content string) error {
	s := currentEmailDelivery()
	// One selector controls delivery. Never fall back to a second provider:
	// a failed response does not prove that the first provider did not send.
	switch s.provider {
	case "resend":
		return sendResendEmail(s.resendKey, s.resendFrom, s.systemName, subject, receiver, content)
	case "", "smtp": // Preserve existing installations without a selector.
	default:
		return NewMessage("Email sending method must be SMTP or Resend")
	}
	if strings.TrimSpace(s.server) == "" {
		return NewMessage("SMTP server is not configured")
	}
	_, domain, ok := strings.Cut(s.from, "@")
	if !ok {
		return fmt.Errorf("invalid SMTP account")
	}
	id := fmt.Sprintf("<%d.%s@%s>", time.Now().UnixNano(), GetRandomString(12), domain)
	encodedSubject := fmt.Sprintf("=?UTF-8?B?%s?=", base64.StdEncoding.EncodeToString([]byte(subject)))
	mail := []byte(fmt.Sprintf("To: %s\r\n"+
		"From: %s <%s>\r\n"+
		"Subject: %s\r\n"+
		"Date: %s\r\n"+
		"Message-ID: %s\r\n"+ // Include a Message-ID header.
		"Content-Type: text/html; charset=UTF-8\r\n\r\n%s\r\n",
		receiver, s.systemName, s.from, encodedSubject, time.Now().Format(time.RFC1123Z), id, content))
	addr := fmt.Sprintf("%s:%d", s.server, s.port)
	to := strings.Split(receiver, ";")
	client, err := s.newSMTPClient(addr)
	if err != nil {
		return err
	}
	defer func() { _ = client.Close() }()
	if s.account != "" && s.token != "" {
		if err = client.Auth(s.smtpAuth(s.account, s.token)); err != nil {
			return err
		}
	}
	if err = client.Mail(s.from); err != nil {
		return err
	}
	for _, receiver := range to {
		if err = client.Rcpt(receiver); err != nil {
			return err
		}
	}
	w, err := client.Data()
	if err != nil {
		return err
	}
	_, err = w.Write(mail)
	if err != nil {
		return err
	}
	err = w.Close()
	if err != nil {
		return err
	}
	err = client.Quit()
	if err != nil {
		SysError(LogText("failed to send email %s", EmailDeliveryLogText(receiver, err)))
	}
	return err
}
