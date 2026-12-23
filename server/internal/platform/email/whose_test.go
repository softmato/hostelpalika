package email

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
)

// Every mail says whose it is: the hostel it is about, or Ours. TS has the compiler do this
// (EmailFrom in packages/shared/src/email/sender.ts); Go has this test.
func TestEveryMailSaysWhose(t *testing.T) {
	mails := 0
	err := filepath.WalkDir("../..", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		files := token.NewFileSet()
		file, err := parser.ParseFile(files, path, nil, 0)
		if err != nil {
			return err
		}
		ast.Inspect(file, func(n ast.Node) bool {
			lit, ok := n.(*ast.CompositeLit)
			if !ok {
				return true
			}
			kind, ok := lit.Type.(*ast.SelectorExpr)
			if !ok || len(lit.Elts) == 0 || kind.Sel.Name != "Message" && kind.Sel.Name != "Notification" {
				return true
			}
			if pkg, ok := kind.X.(*ast.Ident); !ok || pkg.Name != "email" {
				return true
			}
			mails++
			for _, e := range lit.Elts {
				if kv, ok := e.(*ast.KeyValueExpr); ok {
					if key, ok := kv.Key.(*ast.Ident); ok && (key.Name == "HostelID" || key.Name == "Ours") {
						return true
					}
				}
			}
			t.Errorf("%s: this mail does not say whose it is. Fill HostelID, or set Ours when HostelPalika writes for itself.", files.Position(lit.Pos()))
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if mails < 60 {
		t.Fatalf("found only %d mails: the search is broken", mails)
	}
}
